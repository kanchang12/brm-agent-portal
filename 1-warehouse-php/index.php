<?php
// Warehouse system. One file handles every request; data lives in SQL tables.
declare(strict_types=1);

const SITE_ID = 'warehouse';
const NETWORK = 'warehouse_project';
const PROJECT = 'Warehouse rollout';
const SYSTEM = 'Warehouse system';

function setting(string $name, string $default = ''): string
{
    $value = getenv($name);
    return $value === false || $value === '' ? $default : $value;
}

function send(int $status, $body, string $type = 'application/json; charset=utf-8'): void
{
    http_response_code($status);
    header("Content-Type: $type");
    header('Cache-Control: no-store');
    echo is_string($body) ? $body : json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function open_to_other_sites(): void
{
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id');
    header('Access-Control-Max-Age: 600');
}

// The address the caller used, so the published files point back to this site.
function base_url(): string
{
    $host = $_SERVER['HTTP_HOST'] ?? '';
    if (!preg_match('/^[A-Za-z0-9.\-]+(:\d+)?$/', $host)) {
        send(400, ['error' => 'Bad host.']);
    }
    $local = (bool) preg_match('/^(localhost|127\.0\.0\.1)(:|$)/', $host);
    return ($local ? 'http' : 'https') . "://$host";
}

function b64url_encode(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

function b64url_decode(string $text): string
{
    return (string) base64_decode(strtr($text, '-_', '+/'));
}

function login_secret(): string
{
    $secret = setting('LOGIN_SECRET');
    return strlen($secret) >= 16 ? $secret : '';
}

function make_token(string $username): string
{
    $head = b64url_encode('{"alg":"HS256","typ":"JWT"}');
    $body = b64url_encode(json_encode(['sub' => $username, 'aud' => SITE_ID, 'exp' => time() + 600]));
    return "$head.$body." . b64url_encode(hash_hmac('sha256', "$head.$body", login_secret(), true));
}

// Who is asking. Returns '' unless the token is signed, unexpired and made for this site.
function caller(): string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (login_secret() === '' || !preg_match('/^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/', $header, $part)) {
        return '';
    }
    $expected = hash_hmac('sha256', "$part[1].$part[2]", login_secret(), true);
    if (!hash_equals($expected, b64url_decode($part[3]))) {
        return '';
    }
    $head = json_decode(b64url_decode($part[1]), true);
    $claims = json_decode(b64url_decode($part[2]), true);
    $valid = is_array($head) && ($head['alg'] ?? '') === 'HS256' && is_array($claims)
        && ($claims['aud'] ?? '') === SITE_ID && is_int($claims['exp'] ?? null) && $claims['exp'] > time()
        && is_string($claims['sub'] ?? null);
    return $valid ? $claims['sub'] : '';
}

function database(): PDO
{
    return new PDO('sqlite:' . __DIR__ . '/warehouse.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
}

function has_access(string $username): bool
{
    $query = database()->prepare('SELECT 1 FROM staff_access WHERE username = ?');
    $query->execute([$username]);
    return $query->fetchColumn() !== false;
}

// The only place project data leaves the database. Refused lines are never read.
function read_project(string $username): array
{
    $db = database();
    $full = $username !== '' && has_access($username);
    $rows = $db->query('SELECT * FROM project_line' . ($full ? '' : ' WHERE is_restricted = 0') . ' ORDER BY id')->fetchAll(PDO::FETCH_ASSOC);
    $lines = [];
    foreach ($rows as $row) {
        $line = ['label' => $row['label'], 'visibility' => $row['is_restricted'] ? 'restricted' : 'public', 'text' => $row['body']];
        if ($row['approved_gbp'] !== null) {
            $line += ['approved_gbp' => (int) $row['approved_gbp'], 'forecast_gbp' => (int) $row['forecast_gbp']];
        }
        $lines[] = $line;
    }
    return [
        'project' => PROJECT,
        'system' => SYSTEM,
        'access' => $full ? 'full' : 'public only',
        'lines' => $lines,
        'hidden_lines' => (int) $db->query('SELECT COUNT(*) FROM project_line')->fetchColumn() - count($lines),
    ];
}

function handle_mcp(): void
{
    $call = json_decode((string) file_get_contents('php://input', false, null, 0, 65536), true);
    if (!is_array($call) || !is_string($call['method'] ?? null)) {
        send(400, ['jsonrpc' => '2.0', 'id' => null, 'error' => ['code' => -32700, 'message' => 'Invalid request.']]);
    }
    if (!array_key_exists('id', $call)) {
        http_response_code(202);
        exit;
    }
    $reply = ['jsonrpc' => '2.0', 'id' => $call['id']];
    if ($call['method'] === 'initialize') {
        $reply['result'] = ['protocolVersion' => '2025-06-18', 'capabilities' => ['tools' => new stdClass()], 'serverInfo' => ['name' => SYSTEM, 'version' => '1']];
    } elseif ($call['method'] === 'ping') {
        $reply['result'] = new stdClass();
    } elseif ($call['method'] === 'tools/list') {
        $reply['result'] = ['tools' => [[
            'name' => 'read_project',
            'description' => 'Read the lines of the ' . PROJECT . ' project that the signed-in person may see.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
        ]]];
    } elseif ($call['method'] === 'tools/call' && ($call['params']['name'] ?? '') === 'read_project') {
        $text = json_encode(read_project(caller()), JSON_UNESCAPED_UNICODE);
        $reply['result'] = ['content' => [['type' => 'text', 'text' => $text]], 'isError' => false];
    } else {
        $reply['error'] = ['code' => -32601, 'message' => 'Unknown method or tool.'];
    }
    send(200, $reply);
}

function handle_login(): void
{
    $form = json_decode((string) file_get_contents('php://input', false, null, 0, 65536), true);
    $username = is_string($form['username'] ?? null) ? $form['username'] : '';
    $password = is_string($form['password'] ?? null) ? $form['password'] : '';
    if (login_secret() === '') {
        send(503, ['error' => 'Sign-in is off. Set LOGIN_SECRET (16 characters or more).']);
    }
    if (!hash_equals(setting('DEMO_PASSWORD', 'demo1234'), $password) || !has_access($username)) {
        send(401, ['error' => 'This system does not accept that account.']);
    }
    send(200, ['username' => $username, 'token' => make_token($username)]);
}

function published(string $file): void
{
    open_to_other_sites();
    send(200, str_replace('__BASE__', base_url(), (string) file_get_contents(__DIR__ . "/agent/$file")));
}

$path = (string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'];
header('X-Content-Type-Options: nosniff');

if ($method === 'OPTIONS') {
    open_to_other_sites();
    http_response_code(204);
    exit;
}
if ($path === '/mcp') {
    open_to_other_sites();
    if ($method !== 'POST') {
        send(405, ['error' => 'Use POST.']);
    }
    handle_mcp();
}
if ($path === '/api/login' && $method === 'POST') {
    handle_login();
}
match ($path) {
    '/' => send(200, (string) file_get_contents(__DIR__ . '/public/index.html'), 'text/html; charset=utf-8'),
    '/site.js' => send(200, (string) file_get_contents(__DIR__ . '/public/site.js'), 'text/javascript; charset=utf-8'),
    '/api/lines' => send(200, read_project(caller())),
    '/agent-manifest.json' => published('agent-manifest.json'),
    '/links.json' => published('links.json'),
    '/' . NETWORK . '.network.json' => published('network.json'),
    '/health' => send(200, ['ok' => true]),
    default => send(404, ['error' => 'Not found.']),
};
