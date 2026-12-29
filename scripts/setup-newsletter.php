<?php
// 幂等安装订阅表单并同步店面插件。
$root = getenv( 'WORDPRESS_PATH' );
if ( ! $root || ! is_file( $root . '/wp-load.php' ) ) {
    throw new RuntimeException( '请配置 WORDPRESS_PATH。' );
}
if ( ! copy( __DIR__ . '/../wordpress/wokiee-information.php', $root . '/wp-content/mu-plugins/wokiee-information.php' ) ) {
    throw new RuntimeException( '订阅插件安装失败。' );
}
require $root . '/wp-load.php';
if ( ! class_exists( 'GFAPI' ) || ! defined( 'WPGRAPHQL_GF_VERSION' ) ) {
    throw new RuntimeException( '请启用 Gravity Forms 与 WPGraphQL for Gravity Forms。' );
}
$id = absint( get_option( 'wokiee_newsletter_form_id', 0 ) );
if ( ! $id || ! GFAPI::get_form( $id ) ) {
    $definition = json_decode( file_get_contents( __DIR__ . '/../wordpress/newsletter-form.json' ), true, 512, JSON_THROW_ON_ERROR );
    $id = GFAPI::add_form( $definition['forms'][0] );
    if ( is_wp_error( $id ) ) {
        throw new RuntimeException( $id->get_error_message() );
    }
    update_option( 'wokiee_newsletter_form_id', $id, false );
}
echo wp_json_encode( [ 'formId' => $id ] ) . "\n";
