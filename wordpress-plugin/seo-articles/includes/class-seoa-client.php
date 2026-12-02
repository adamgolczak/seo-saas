<?php
/**
 * Signed requests to the app. Every answer to a signed request must carry a
 * valid signature bound to our nonce, or it is ignored.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Client {

	/**
	 * POST a signed JSON request to /api/plugin/v1/<route>.
	 *
	 * @param string $route Endpoint name (pull, ack, sync, media, disconnect).
	 * @param array  $data  JSON body.
	 * @param array  $opts  'file' => path to stream a binary answer into; 'timeout'.
	 * @return array|WP_Error [ 'code' => int, 'json' => array|null, 'file' => string|null ]
	 */
	public static function post( $route, $data, $opts = array() ) {
		$result = self::attempt( $route, $data, $opts );
		// Our clock is off: the app told us its time in a signed answer. Retry once.
		if ( is_wp_error( $result ) && 'stale_timestamp' === $result->get_error_code() ) {
			$result = self::attempt( $route, $data, $opts );
		}
		return $result;
	}

	private static function attempt( $route, $data, $opts ) {
		$conn = SEOA_Settings::connection();
		if ( ! $conn ) {
			return new WP_Error( 'not_connected', 'Not connected.' );
		}
		$state = SEOA_Settings::state();
		$body  = wp_json_encode( $data );
		$time  = time() + (int) $state['clock_offset'];
		$nonce = SEOA_Signer::new_nonce();
		$sig   = SEOA_Signer::sign(
			$conn['secret'],
			'p2a',
			$route,
			$conn['site_id'],
			$conn['key_version'],
			$time,
			$nonce,
			hash( 'sha256', $body )
		);
		$args = array(
			'timeout'     => isset( $opts['timeout'] ) ? (int) $opts['timeout'] : 30,
			'redirection' => 0,
			'headers'     => array(
				'Content-Type'     => 'application/json',
				'X-Seoa-Site'      => $conn['site_id'],
				'X-Seoa-Key'       => (string) $conn['key_version'],
				'X-Seoa-Time'      => (string) $time,
				'X-Seoa-Nonce'     => $nonce,
				'X-Seoa-Signature' => $sig,
			),
			'body'        => $body,
		);
		$file = isset( $opts['file'] ) ? $opts['file'] : null;
		if ( $file ) {
			$args['stream']   = true;
			$args['filename'] = $file;
		}

		$res = wp_remote_post( self::url( $route ), $args );
		if ( is_wp_error( $res ) ) {
			return new WP_Error( 'http_error', $res->get_error_message() );
		}
		$code     = (int) wp_remote_retrieve_response_code( $res );
		$raw      = $file ? null : wp_remote_retrieve_body( $res );
		$body_sha = $file ? ( file_exists( $file ) ? hash_file( 'sha256', $file ) : hash( 'sha256', '' ) ) : hash( 'sha256', $raw );

		$signed = self::response_signed( $res, $conn, $route, $nonce, $body_sha );
		if ( ! $signed ) {
			// Unsigned answers (unknown site, bad signature, proxies) are never trusted.
			$json  = $file ? null : json_decode( $raw, true );
			$error = is_array( $json ) && isset( $json['error'] ) ? sanitize_key( $json['error'] ) : 'unsigned_response';
			return new WP_Error( $error, sprintf( 'HTTP %d (%s)', $code, $error ), array( 'status' => $code, 'signed' => false ) );
		}

		if ( $file && 200 === $code ) {
			return array(
				'code' => $code,
				'json' => null,
				'file' => $file,
			);
		}
		$json = $file ? json_decode( (string) file_get_contents( $file ), true ) : json_decode( $raw, true );
		if ( $code >= 400 ) {
			$error = is_array( $json ) && isset( $json['error'] ) ? sanitize_key( $json['error'] ) : 'http_' . $code;
			if ( 'key_revoked' === $error ) {
				// Signed by the app with our (now revoked) key: safe to believe.
				SEOA_Settings::forget_connection( 'revoked' );
			}
			if ( 'site_moved' === $error ) {
				// The app saw another address than the connected one (staging
				// copy, moved site). Stop pulling from this address; keep the
				// secret, the live copy of the site is fine.
				SEOA_Settings::update_state( array( 'site_moved' => SEOA_Settings::url_key( home_url( '/' ) ) ) );
			}
			if ( 'stale_timestamp' === $error && is_array( $json ) && isset( $json['server_time'] ) ) {
				SEOA_Settings::update_state( array( 'clock_offset' => (int) $json['server_time'] - time() ) );
			}
			return new WP_Error( $error, sprintf( 'HTTP %d (%s)', $code, $error ), array( 'status' => $code, 'signed' => true ) );
		}
		return array(
			'code' => $code,
			'json' => is_array( $json ) ? $json : array(),
			'file' => null,
		);
	}

	private static function response_signed( $res, $conn, $route, $nonce, $body_sha ) {
		$sig  = wp_remote_retrieve_header( $res, 'x-seoa-signature' );
		$time = wp_remote_retrieve_header( $res, 'x-seoa-time' );
		$key  = wp_remote_retrieve_header( $res, 'x-seoa-key' );
		$site = wp_remote_retrieve_header( $res, 'x-seoa-site' );
		$echo = wp_remote_retrieve_header( $res, 'x-seoa-nonce' );
		if ( ! is_string( $sig ) || ! is_string( $time ) || ! ctype_digit( $time ) ) {
			return false;
		}
		if ( (string) $conn['key_version'] !== (string) $key || $conn['site_id'] !== $site || $nonce !== $echo ) {
			return false;
		}
		$expected = SEOA_Signer::sign( $conn['secret'], 'a2p-res', $route, $conn['site_id'], $conn['key_version'], $time, $nonce, $body_sha );
		return SEOA_Signer::equals( $expected, $sig );
	}

	public static function url( $route ) {
		return untrailingslashit( SEOA_API_URL ) . '/api/plugin/v1/' . $route;
	}

	/**
	 * Unsigned connect exchange: one-time code + PKCE verifier for the secret.
	 *
	 * @return array|WP_Error [ site_id, secret, key_version ]
	 */
	public static function exchange_code( $code, $verifier ) {
		$res = wp_remote_post(
			self::url( 'connect' ),
			array(
				'timeout'     => 30,
				'redirection' => 0,
				'headers'     => array( 'Content-Type' => 'application/json' ),
				'body'        => wp_json_encode(
					array(
						'code'       => $code,
						'verifier'   => $verifier,
						'install_id' => SEOA_Settings::install_id(),
						'env'        => SEOA_Settings::env(),
					)
				),
			)
		);
		if ( is_wp_error( $res ) ) {
			return new WP_Error( 'http_error', $res->get_error_message() );
		}
		$json = json_decode( wp_remote_retrieve_body( $res ), true );
		$code = (int) wp_remote_retrieve_response_code( $res );
		if ( 200 !== $code || ! is_array( $json ) || empty( $json['site_id'] ) || empty( $json['secret'] ) ) {
			$error = is_array( $json ) && isset( $json['error'] ) ? sanitize_key( $json['error'] ) : 'http_' . $code;
			return new WP_Error( $error, $error );
		}
		if ( ! preg_match( '/^[0-9a-f-]{36}$/', $json['site_id'] ) || ! preg_match( '/^[A-Za-z0-9_-]{43}$/', $json['secret'] ) ) {
			return new WP_Error( 'bad_response', 'bad_response' );
		}
		return $json;
	}
}
