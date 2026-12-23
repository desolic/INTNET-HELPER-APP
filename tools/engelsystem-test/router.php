<?php
// Router für den PHP-Testserver: echte Dateien (CSS/JS/Fonts) direkt ausliefern, alles andere an index.php.
// Der Ordner kommt aus dem Aufruf im Ordner des Engelsystems: php -S 127.0.0.1:8080 -t public router.php
$root = $_SERVER['DOCUMENT_ROOT'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path !== '/' && is_file($root . $path)) {
    return false;
}
require $root . '/index.php';
