<?php
// Prints the plugin signer's signature for a JSON test vector (argv[1]).
define( 'ABSPATH', __DIR__ );
require __DIR__ . '/../../wordpress-plugin/seo-articles/includes/class-seoa-signer.php';
$v = json_decode( $argv[1], true );
echo SEOA_Signer::sign( $v['secret'], $v['direction'], $v['route'], $v['siteId'], $v['keyVersion'], $v['time'], $v['nonce'], hash( 'sha256', $v['body'] ) ), "\n";
