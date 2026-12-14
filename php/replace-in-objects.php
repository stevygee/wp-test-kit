<?php
/**
 * Replace a string inside serialized PHP objects in wp_options.
 *
 * WP-CLI's search-replace refuses to unserialize objects, so plugin settings
 * stored as objects (Borlabs Cookie DTOs, Elementor log items…) keep the
 * production URL. This runs with plugins loaded, so their classes autoload.
 *
 * Usage: wp eval-file replace-in-objects.php <from> <to> [option name LIKE pattern]
 *
 * @package wp-test-kit
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

list( $tk_from, $tk_to ) = $args;
$tk_option_like = $args[2] ?? '%';
global $wpdb;

$tk_walk = function ( $value ) use ( &$tk_walk, $tk_from, $tk_to ) {
	if ( is_string( $value ) ) {
		return str_replace( $tk_from, $tk_to, $value );
	}
	if ( is_array( $value ) ) {
		foreach ( $value as $key => $item ) {
			$value[ $key ] = $tk_walk( $item );
		}
		return $value;
	}
	if ( is_object( $value ) && ! $value instanceof __PHP_Incomplete_Class ) {
		$reflection = new ReflectionObject( $value );
		foreach ( $reflection->getProperties() as $property ) {
			if ( $property->isStatic() || ! $property->isInitialized( $value ) ) {
				continue;
			}
			try {
				$property->setValue( $value, $tk_walk( $property->getValue( $value ) ) );
			} catch ( Error $e ) {
				// Readonly property: leave it.
				continue;
			}
		}
	}
	return $value;
};

$tk_rows = $wpdb->get_results(
	$wpdb->prepare(
		"SELECT option_id, option_name, option_value FROM {$wpdb->options} WHERE option_value LIKE %s AND option_value LIKE %s AND option_name LIKE %s",
		'%' . $wpdb->esc_like( $tk_from ) . '%',
		'%O:%',
		$tk_option_like
	)
);

foreach ( $tk_rows as $tk_row ) {
	$tk_value = @unserialize( $tk_row->option_value ); // phpcs:ignore
	if ( false === $tk_value ) {
		continue;
	}
	$tk_new = serialize( $tk_walk( $tk_value ) ); // phpcs:ignore
	if ( $tk_new !== $tk_row->option_value && false === strpos( $tk_new, 'O:22:"__PHP_Incomplete_Class"' ) ) {
		$wpdb->update( $wpdb->options, array( 'option_value' => $tk_new ), array( 'option_id' => $tk_row->option_id ) );
		WP_CLI::log( "  {$tk_row->option_name}" );
	}
}
wp_cache_flush();
