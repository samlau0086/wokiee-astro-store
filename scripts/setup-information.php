<?php
// 幂等安装联系表单。商店信息页面由 Astro 静态生成。
$root = getenv( 'WORDPRESS_PATH' );
if ( ! $root || ! is_file( $root . '/wp-load.php' ) ) {
    throw new RuntimeException( '请配置 WORDPRESS_PATH。' );
}
$target = $root . '/wp-content/mu-plugins/wokiee-information.php';
if ( ! is_dir( dirname( $target ) ) ) {
    mkdir( dirname( $target ), 0755, true );
}
if ( ! copy( __DIR__ . '/../wordpress/wokiee-information.php', $target ) ) {
    throw new RuntimeException( '内容页插件安装失败。' );
}
require $root . '/wp-load.php';
if ( ! class_exists( 'GFAPI' ) || ! defined( 'WPGRAPHQL_GF_VERSION' ) ) {
    throw new RuntimeException( '请启用 Gravity Forms 与 WPGraphQL for Gravity Forms。' );
}
$form_id = wokiee_contact_form_id();
if ( ! $form_id || ! GFAPI::get_form( $form_id ) ) {
    $data = json_decode( file_get_contents( __DIR__ . '/../wordpress/contact-form.json' ), true, 512, JSON_THROW_ON_ERROR );
    $form_id = GFAPI::add_form( $data['forms'][0] );
    if ( is_wp_error( $form_id ) ) {
        throw new RuntimeException( $form_id->get_error_message() );
    }
    update_option( 'wokiee_contact_form_id', $form_id, false );
}
echo wp_json_encode( [ 'formId' => $form_id ], JSON_PRETTY_PRINT ) . "\n";
