<?php
/**
 * Polling (D15): WP-Cron pulls commands every 5 minutes. The app can wake us
 * with a signed, data-free ping to admin-ajax (we schedule an immediate pull)
 * and by hitting wp-cron.php.
 */

defined( 'ABSPATH' ) || exit;

final class SEOA_Runner {
	const HOOK        = 'seoa_pull';
	const HOOK_NOW    = 'seoa_pull_now';
	const LOCK        = 'seoa_pull_lock';
	const NONCES      = 'seoa_seen_nonces';
	const BUDGET_SECS = 40;

	public static function init() {
		add_filter( 'cron_schedules', array( __CLASS__, 'schedules' ) );
		add_action( self::HOOK, array( __CLASS__, 'pull' ) );
		add_action( self::HOOK_NOW, array( __CLASS__, 'pull' ) );
		add_action( 'wp_ajax_nopriv_seoa_ping', array( __CLASS__, 'ping' ) );
		add_action( 'wp_ajax_seoa_ping', array( __CLASS__, 'ping' ) );
		add_action( 'init', array( __CLASS__, 'ensure_scheduled' ) );
	}

	public static function schedules( $schedules ) {
		$schedules['seoa_5min'] = array(
			'interval' => 300,
			'display'  => 'Every 5 minutes (Artykuły SEO)',
		);
		return $schedules;
	}

	public static function activate() {
		SEOA_Settings::install_id();
		self::ensure_scheduled();
	}

	public static function deactivate() {
		wp_clear_scheduled_hook( self::HOOK );
		wp_clear_scheduled_hook( self::HOOK_NOW );
		delete_option( self::LOCK );
	}

	public static function ensure_scheduled() {
		if ( ! wp_next_scheduled( self::HOOK ) ) {
			wp_schedule_event( time() + 60, 'seoa_5min', self::HOOK );
		}
	}

	/** Make sure a pull is due now (moves a later one-off pull forward). */
	public static function schedule_now() {
		$next = wp_next_scheduled( self::HOOK_NOW );
		if ( $next && $next <= time() ) {
			return;
		}
		if ( $next ) {
			wp_unschedule_event( $next, self::HOOK_NOW );
		}
		wp_schedule_single_event( time() - 1, self::HOOK_NOW );
	}

	/** Atomic lock in the options table (add_option fails if the row exists). */
	private static function lock() {
		if ( add_option( self::LOCK, time(), '', false ) ) {
			return true;
		}
		$since = (int) get_option( self::LOCK );
		if ( $since && time() - $since < 5 * MINUTE_IN_SECONDS ) {
			return false;
		}
		// A crashed run left it behind: take it over.
		update_option( self::LOCK, time(), false );
		return true;
	}

	private static function unlock() {
		delete_option( self::LOCK );
	}

	/**
	 * Check in, send edit reports, run commands, ack each one. Repeats while
	 * the app has more and the time budget lasts.
	 *
	 * @return array|WP_Error summary
	 */
	public static function pull() {
		if ( ! SEOA_Settings::connection() ) {
			return new WP_Error( 'not_connected', 'Not connected.' );
		}
		if ( SEOA_Settings::moved() ) {
			// A copy at another address must not take the live site's commands.
			SEOA_Settings::update_state( array( 'last_error' => 'site_moved' ) );
			return new WP_Error( 'site_moved', 'The site address differs from the connected one.' );
		}
		if ( ! self::lock() ) {
			return new WP_Error( 'busy', 'Another pull is running.' );
		}
		if ( function_exists( 'set_time_limit' ) ) {
			@set_time_limit( 120 ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		}
		$started = time();
		$done    = 0;
		$result  = null;
		try {
			for ( $round = 0; $round < 5; $round++ ) {
				$reports = SEOA_Posts::pending_reports();
				$res     = SEOA_Client::post(
					'pull',
					array(
						'env'     => SEOA_Settings::env(),
						'changes' => $reports,
					)
				);
				SEOA_Settings::update_state( array( 'last_pull_at' => time() ) );
				if ( is_wp_error( $res ) ) {
					SEOA_Settings::update_state( array( 'last_error' => $res->get_error_code() ) );
					$result = $res;
					break;
				}
				SEOA_Settings::update_state(
					array(
						'last_ok_at' => time(),
						'last_error' => null,
						'keep_mode'  => ! empty( $res['json']['keep_mode'] ),
						'site_moved' => null,
					)
				);
				SEOA_Settings::remember_home_url(); // the app accepted this address
				if ( $reports ) {
					SEOA_Posts::clear_reports( $reports );
				}
				$commands = isset( $res['json']['commands'] ) && is_array( $res['json']['commands'] ) ? $res['json']['commands'] : array();
				foreach ( $commands as $cmd ) {
					if ( time() - $started > self::BUDGET_SECS ) {
						break 2; // the lease expires and the app hands it out again
					}
					$out = SEOA_Commands::run( $cmd );
					$ack = SEOA_Client::post( 'ack', array_merge( array( 'command_id' => isset( $cmd['id'] ) ? $cmd['id'] : '' ), $out ) );
					if ( is_wp_error( $ack ) ) {
						SEOA_Settings::update_state( array( 'last_error' => 'ack_' . $ack->get_error_code() ) );
					}
					++$done;
				}
				if ( count( $commands ) < 5 || time() - $started > self::BUDGET_SECS ) {
					break;
				}
			}
		} finally {
			self::unlock();
		}
		return $result ? $result : array( 'commands' => $done );
	}

	/** Signed wake-up from the app: no data, just "pull now". */
	public static function ping() {
		$conn = SEOA_Settings::connection();
		if ( ! $conn ) {
			wp_send_json( array( 'error' => 'not_connected' ), 401 );
		}
		$h     = array(
			'site'  => isset( $_SERVER['HTTP_X_SEOA_SITE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_SEOA_SITE'] ) ) : '',
			'key'   => isset( $_SERVER['HTTP_X_SEOA_KEY'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_SEOA_KEY'] ) ) : '',
			'time'  => isset( $_SERVER['HTTP_X_SEOA_TIME'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_SEOA_TIME'] ) ) : '',
			'nonce' => isset( $_SERVER['HTTP_X_SEOA_NONCE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_SEOA_NONCE'] ) ) : '',
			'sig'   => isset( $_SERVER['HTTP_X_SEOA_SIGNATURE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_X_SEOA_SIGNATURE'] ) ) : '',
		);
		$body  = (string) file_get_contents( 'php://input' );
		$check = self::verify_ping( $conn, $h, $body, time() + (int) SEOA_Settings::state()['clock_offset'] );
		if ( true !== $check ) {
			wp_send_json( array( 'error' => $check ), 401 );
		}
		self::schedule_now();
		wp_send_json( array( 'ok' => true ) );
	}

	/**
	 * Verify an app → plugin request: site, key, signature, time window, nonce.
	 *
	 * @return true|string error code
	 */
	public static function verify_ping( $conn, $h, $body, $now ) {
		if ( $h['site'] !== $conn['site_id'] || (string) $conn['key_version'] !== $h['key'] ) {
			return 'unknown_key';
		}
		if ( ! ctype_digit( $h['time'] ) || ! SEOA_Signer::valid_nonce( $h['nonce'] ) ) {
			return 'bad_headers';
		}
		$expected = SEOA_Signer::sign( $conn['secret'], 'a2p', 'ping', $conn['site_id'], $conn['key_version'], $h['time'], $h['nonce'], hash( 'sha256', $body ) );
		if ( ! SEOA_Signer::equals( $expected, $h['sig'] ) ) {
			return 'bad_signature';
		}
		if ( abs( $now - (int) $h['time'] ) > SEOA_Signer::WINDOW ) {
			return 'stale_timestamp';
		}
		// Replay protection: remember nonces for twice the window.
		$seen = get_option( self::NONCES, array() );
		$seen = is_array( $seen ) ? $seen : array();
		foreach ( $seen as $n => $t ) {
			if ( $now - (int) $t > 2 * SEOA_Signer::WINDOW ) {
				unset( $seen[ $n ] );
			}
		}
		if ( isset( $seen[ $h['nonce'] ] ) ) {
			return 'replayed_nonce';
		}
		$seen[ $h['nonce'] ] = $now;
		if ( count( $seen ) > 500 ) {
			$seen = array_slice( $seen, -500, null, true );
		}
		update_option( self::NONCES, $seen, false );
		return true;
	}
}
