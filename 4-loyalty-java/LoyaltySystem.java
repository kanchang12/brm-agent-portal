import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/** Loyalty system. Plain Java, no libraries. Its project is an XML file. */
public final class LoyaltySystem {
    private static final String SITE_ID = "loyalty";
    private static final String NETWORK = "loyalty_app_project";
    private static final String SYSTEM = "Loyalty system";
    private static final Pattern BEARER = Pattern.compile("Bearer ([\\w-]+)\\.([\\w-]+)\\.([\\w-]+)");
    private static final Pattern HOST = Pattern.compile("[A-Za-z0-9.\\-]+(:\\d+)?");
    private static final Map<String, String> PUBLISHED = Map.of(
        "/agent-manifest.json", "agent-manifest.json",
        "/links.json", "links.json",
        "/" + NETWORK + ".network.json", "network.json");

    private static final String SECRET = env("LOGIN_SECRET", "").length() >= 16 ? env("LOGIN_SECRET", "") : "";
    private static final String PASSWORD = env("DEMO_PASSWORD", "demo1234");
    private static final Element PROJECT = loadProject();
    private static final Set<String> USERS = loadUsers();

    public static void main(String[] args) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(Integer.parseInt(env("PORT", "8000"))), 0);
        server.createContext("/", LoyaltySystem::handle);
        server.setExecutor(Executors.newFixedThreadPool(8));
        server.start();
        System.out.println(SYSTEM + " is running");
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isEmpty() ? fallback : value;
    }

    private static Element loadProject() {
        try {
            return DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(Path.of("project.xml").toFile()).getDocumentElement();
        } catch (Exception error) {
            throw new IllegalStateException("project.xml could not be read", error);
        }
    }

    private static Set<String> loadUsers() {
        Set<String> users = new HashSet<>();
        NodeList nodes = PROJECT.getElementsByTagName("user");
        for (int i = 0; i < nodes.getLength(); i++) users.add(nodes.item(i).getTextContent());
        return users;
    }

    /** The only place project data leaves the XML. Refused lines are only counted. */
    private static Map<String, Object> readProject(String username) {
        boolean full = USERS.contains(username);
        List<Object> lines = new ArrayList<>();
        int hidden = 0;
        NodeList nodes = PROJECT.getElementsByTagName("line");
        for (int i = 0; i < nodes.getLength(); i++) {
            Element node = (Element) nodes.item(i);
            boolean open = node.getAttribute("security").equals("PUBLIC");
            if (!open && !full) {
                hidden++;
                continue;
            }
            Map<String, Object> line = map("label", node.getAttribute("label"),
                "visibility", open ? "public" : "restricted", "text", node.getTextContent());
            if (node.hasAttribute("approved")) {
                line.put("approved_gbp", Long.valueOf(node.getAttribute("approved")));
                line.put("forecast_gbp", Long.valueOf(node.getAttribute("forecast")));
            }
            lines.add(line);
        }
        return map("project", PROJECT.getAttribute("name"), "system", SYSTEM,
            "access", full ? "full" : "public only", "lines", lines, "hidden_lines", hidden);
    }

    private static byte[] sign(String text) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return mac.doFinal(text.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String encode(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String makeToken(String username) {
        long expires = System.currentTimeMillis() / 1000 + 600;
        String text = encode("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8)) + "."
            + encode(Json.write(map("sub", username, "aud", SITE_ID, "exp", expires)).getBytes(StandardCharsets.UTF_8));
        return text + "." + encode(sign(text));
    }

    /** Who is asking. Returns "" unless the token is signed, unexpired and made for this site. */
    private static String caller(HttpExchange exchange) {
        String header = exchange.getRequestHeaders().getFirst("Authorization");
        Matcher match = BEARER.matcher(header == null ? "" : header);
        if (SECRET.isEmpty() || !match.matches()) return "";
        try {
            Base64.Decoder decoder = Base64.getUrlDecoder();
            if (!MessageDigest.isEqual(sign(match.group(1) + "." + match.group(2)), decoder.decode(match.group(3)))) return "";
            Map<?, ?> head = (Map<?, ?>) Json.parse(new String(decoder.decode(match.group(1)), StandardCharsets.UTF_8));
            Map<?, ?> claims = (Map<?, ?>) Json.parse(new String(decoder.decode(match.group(2)), StandardCharsets.UTF_8));
            boolean valid = "HS256".equals(head.get("alg")) && SITE_ID.equals(claims.get("aud"))
                && claims.get("exp") instanceof Long expires && expires > System.currentTimeMillis() / 1000;
            return valid && claims.get("sub") instanceof String name ? name : "";
        } catch (IllegalArgumentException | ClassCastException invalid) {
            return "";
        }
    }

    private static Map<String, Object> answerMcp(Map<?, ?> call, String username) {
        Map<String, Object> reply = map("jsonrpc", "2.0", "id", call.get("id"));
        Object tool = call.get("params") instanceof Map<?, ?> params ? params.get("name") : null;
        String method = String.valueOf(call.get("method"));
        if (method.equals("initialize")) {
            reply.put("result", map("protocolVersion", "2025-06-18", "capabilities", map("tools", map()),
                "serverInfo", map("name", SYSTEM, "version", "1")));
        } else if (method.equals("ping")) {
            reply.put("result", map());
        } else if (method.equals("tools/list")) {
            reply.put("result", map("tools", List.of(map("name", "read_project",
                "description", "Read the lines of the " + PROJECT.getAttribute("name") + " project that the signed-in person may see.",
                "inputSchema", map("type", "object", "properties", map())))));
        } else if (method.equals("tools/call") && "read_project".equals(tool)) {
            reply.put("result", map("content", List.of(map("type", "text", "text", Json.write(readProject(username)))), "isError", false));
        } else {
            reply.put("error", map("code", -32601, "message", "Unknown method or tool."));
        }
        return reply;
    }

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) map.put((String) pairs[i], pairs[i + 1]);
        return map;
    }

    private static Map<?, ?> readJson(HttpExchange exchange) throws IOException {
        byte[] body = exchange.getRequestBody().readNBytes(65536);
        try {
            return Json.parse(new String(body, StandardCharsets.UTF_8)) instanceof Map<?, ?> map ? map : null;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private static void send(HttpExchange exchange, int status, Object body, String type) throws IOException {
        byte[] bytes = (body instanceof String text ? text : Json.write(body)).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", type);
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.sendResponseHeaders(status, exchange.getRequestMethod().equals("HEAD") ? -1 : bytes.length);
        if (!exchange.getRequestMethod().equals("HEAD")) exchange.getResponseBody().write(bytes);
    }

    private static void send(HttpExchange exchange, int status, Object body) throws IOException {
        send(exchange, status, body, "application/json; charset=utf-8");
    }

    private static void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            route(exchange);
        } catch (RuntimeException error) {
            error.printStackTrace();
        }
    }

    private static void route(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        String method = exchange.getRequestMethod();
        if (path.equals("/mcp") || PUBLISHED.containsKey(path)) {
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
            exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id");
            exchange.getResponseHeaders().set("Access-Control-Max-Age", "600");
        }
        if (method.equals("OPTIONS")) {
            exchange.sendResponseHeaders(204, -1);
        } else if (PUBLISHED.containsKey(path)) {
            publish(exchange, PUBLISHED.get(path));
        } else if (path.equals("/mcp")) {
            mcp(exchange);
        } else if (path.equals("/api/login") && method.equals("POST")) {
            login(exchange);
        } else if (path.equals("/api/lines")) {
            send(exchange, 200, readProject(caller(exchange)));
        } else if (path.equals("/health")) {
            send(exchange, 200, map("ok", true));
        } else if (path.equals("/")) {
            send(exchange, 200, Files.readString(Path.of("public/index.html")), "text/html; charset=utf-8");
        } else if (path.equals("/site.js")) {
            send(exchange, 200, Files.readString(Path.of("public/site.js")), "text/javascript; charset=utf-8");
        } else {
            send(exchange, 404, map("error", "Not found."));
        }
    }

    /** Sends a published agent file, pointing it back to the address the caller used. */
    private static void publish(HttpExchange exchange, String file) throws IOException {
        String host = exchange.getRequestHeaders().getFirst("Host");
        if (host == null || !HOST.matcher(host).matches()) {
            send(exchange, 400, map("error", "Bad host."));
            return;
        }
        boolean local = host.matches("(localhost|127\\.0\\.0\\.1)(:\\d+)?");
        send(exchange, 200, Files.readString(Path.of("agent", file)).replace("__BASE__", (local ? "http://" : "https://") + host));
    }

    private static void mcp(HttpExchange exchange) throws IOException {
        if (!exchange.getRequestMethod().equals("POST")) {
            send(exchange, 405, map("error", "Use POST."));
            return;
        }
        Map<?, ?> call = readJson(exchange);
        if (call == null || !(call.get("method") instanceof String)) {
            send(exchange, 400, map("jsonrpc", "2.0", "id", null, "error", map("code", -32700, "message", "Invalid request.")));
        } else if (!call.containsKey("id")) {
            exchange.sendResponseHeaders(202, -1);
        } else {
            send(exchange, 200, answerMcp(call, caller(exchange)));
        }
    }

    private static void login(HttpExchange exchange) throws IOException {
        Map<?, ?> form = readJson(exchange);
        String username = form == null ? "" : String.valueOf(form.get("username"));
        String password = form == null ? "" : String.valueOf(form.get("password"));
        if (SECRET.isEmpty()) {
            send(exchange, 503, map("error", "Sign-in is off. Set LOGIN_SECRET (16 characters or more)."));
        } else if (!MessageDigest.isEqual(PASSWORD.getBytes(StandardCharsets.UTF_8), password.getBytes(StandardCharsets.UTF_8)) || !USERS.contains(username)) {
            send(exchange, 401, map("error", "This system does not accept that account."));
        } else {
            send(exchange, 200, map("username", username, "token", makeToken(username)));
        }
    }
}
