<?php
// Router für den PHP-Testserver: echte Dateien (CSS/JS/Fonts) direkt ausliefern, alles andere an index.php.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path !== '/' && is_file('/home/user/engelsystem/engelsystem/public' . $path)) {
    return false;
}
require '/home/user/engelsystem/engelsystem/public/index.php';
