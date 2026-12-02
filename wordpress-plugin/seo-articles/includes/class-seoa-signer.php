<?php
/**
 * HMAC-SHA256 signing, identical to the app's src/lib/plugin/signing.js.
 *
 * String to sign (joined with "\n"): seoa-v1, direction (p2a | a2p |
 * a2p-res | p2a-res), route, site id, key version, unix time, nonce,
 * sha256 hex of the raw body.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Signer {
	const VERSION = 'seoa-v1';
	const WINDOW  = 300;

	public static function string_to_sign( $direction, $route, $site_id, $key_version, $time, $nonce, $body_hash ) {
		return implode(
			"\n",
			array( self::VERSION, $direction, $route, $site_id, (string) $key_version, (string) $time, $nonce, $body_hash )
		);
	}

	public static function sign( $secret, $direction, $route, $site_id, $key_version, $time, $nonce, $body_hash ) {
		return hash_hmac(
			'sha256',
			self::string_to_sign( $direction, $route, $site_id, $key_version, $time, $nonce, $body_hash ),
			$secret
		);
	}

	public static function equals( $expected, $given ) {
		return is_string( $given ) && 1 === preg_match( '/^[0-9a-f]{64}$/', $given ) && hash_equals( $expected, $given );
	}

	public static function new_nonce() {
		return self::b64url( random_bytes( 18 ) );
	}

	public static function b64url( $bytes ) {
		return rtrim( strtr( base64_encode( $bytes ), '+/', '-_' ), '=' );
	}

	public static function valid_nonce( $nonce ) {
		return is_string( $nonce ) && 1 === preg_match( '/^[A-Za-z0-9_-]{16,64}$/', $nonce );
	}
}
