<?php
/**
 * Plugin Name:       PodbijSEO
 * Description:       Connects this site to the PodbijSEO app, which plans, writes and publishes SEO articles.
 * Version:           0.1.8
 * Requires at least: 6.2
 * Requires PHP:      7.4
 * Author:            PodbijSEO
 * License:           GPL-2.0-or-later
 * Text Domain:       seo-articles
 * Domain Path:       /languages
 * Update URI:        http://localhost:3100/api/plugin/v1/update
 *
 * Thin client: all logic lives in the app. The plugin pulls signed commands
 * (publish, update, unpublish, sync) and reports what WordPress has.
 */

defined( 'ABSPATH' ) || exit;

define( 'SEOA_VERSION', '0.1.8' );
define( 'SEOA_FILE', __FILE__ );
define( 'SEOA_DIR', plugin_dir_path( __FILE__ ) );

// App URL seen by the customer's browser. The release build replaces this
// value; wp-config.php may override it (local development).
if ( ! defined( 'SEOA_APP_URL' ) ) {
	define( 'SEOA_APP_URL', 'http://localhost:3100' ); // seoa-build:app-url
}
// App URL for server-to-server calls (differs only in Docker development).
if ( ! defined( 'SEOA_API_URL' ) ) {
	define( 'SEOA_API_URL', SEOA_APP_URL );
}

require_once SEOA_DIR . 'includes/class-seoa-signer.php';
require_once SEOA_DIR . 'includes/class-seoa-settings.php';
require_once SEOA_DIR . 'includes/class-seoa-client.php';
require_once SEOA_DIR . 'includes/class-seoa-posts.php';
require_once SEOA_DIR . 'includes/class-seoa-sync.php';
require_once SEOA_DIR . 'includes/class-seoa-commands.php';
require_once SEOA_DIR . 'includes/class-seoa-runner.php';
require_once SEOA_DIR . 'includes/class-seoa-schema.php';
require_once SEOA_DIR . 'includes/class-seoa-verification.php';
require_once SEOA_DIR . 'includes/class-seoa-admin.php';
require_once SEOA_DIR . 'includes/class-seoa-updater.php';

register_activation_hook( __FILE__, array( 'SEOA_Runner', 'activate' ) );
register_deactivation_hook( __FILE__, array( 'SEOA_Runner', 'deactivate' ) );

add_action(
	'init',
	static function () {
		load_plugin_textdomain( 'seo-articles', false, dirname( plugin_basename( SEOA_FILE ) ) . '/languages' );
	}
);

SEOA_Runner::init();
SEOA_Posts::init();
SEOA_Schema::init();
SEOA_Verification::init();
SEOA_Admin::init();
SEOA_Updater::init();
