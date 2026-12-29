<?php
// Builds the warehouse database: SQL tables, the way this system stores its project.
$path = __DIR__ . '/warehouse.sqlite';
if (file_exists($path)) {
    unlink($path);
}
$db = new PDO("sqlite:$path", null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec('CREATE TABLE project_line (
    id INTEGER PRIMARY KEY, label TEXT NOT NULL, body TEXT NOT NULL,
    is_restricted INTEGER NOT NULL, approved_gbp INTEGER, forecast_gbp INTEGER)');
$db->exec('CREATE TABLE staff_access (username TEXT PRIMARY KEY)');

$line = $db->prepare('INSERT INTO project_line (label, body, is_restricted, approved_gbp, forecast_gbp) VALUES (?, ?, ?, ?, ?)');
$line->execute(['Status', 'Phase 2 of 3 is live at the Leeds depot.', 0, null, null]);
$line->execute(['Budget', '£1,200,000 approved, £1,310,000 forecast.', 1, 1200000, 1310000]);
$line->execute(['Risk', 'Barcode scanners are three weeks late, so go-live moves from 2 February to 23 February 2027.', 1, null, null]);

$staff = $db->prepare('INSERT INTO staff_access (username) VALUES (?)');
$staff->execute(['boss']);
$staff->execute(['warehouse.manager']);
