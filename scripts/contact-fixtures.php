<?php
// 验收仅按随机邮箱查找和清理本次留言，不修改用户内容。
$root = getenv( 'WORDPRESS_PATH' );
if ( ! $root || ! is_file( $root . '/wp-load.php' ) ) {
    throw new RuntimeException( '请配置 WORDPRESS_PATH。' );
}
require $root . '/wp-load.php';
$action = $argv[1] ?? '';
$tag = $argv[2] ?? '';
if ( ! preg_match( '/^[a-f0-9-]{36}$/', $tag ) ) {
    throw new RuntimeException( '需要随机验收标记。' );
}
$id = ( $argv[3] ?? '' ) === 'return' ? wokiee_return_form_id() : wokiee_contact_form_id();
$form = GFAPI::get_form( $id );
if ( ! $form ) {
    throw new RuntimeException( '联系表单不存在。' );
}
$email = 'wokiee-contact-test-' . $tag . '@example.test';
if ( 'check' === $action ) {
    foreach ( $form['notifications'] ?? [] as $notification ) {
        if ( ! array_key_exists( 'isActive', $notification ) || $notification['isActive'] ) {
            throw new RuntimeException( '真实提交验收需要先关闭联系表单通知，避免发送测试邮件。' );
        }
    }
    echo wp_json_encode( [ 'formId' => $id, 'email' => $email ] );
    exit;
}
$entries = GFAPI::get_entries( $id, [
    'status' => 'active',
    'field_filters' => [ [ 'key' => '2', 'operator' => 'is', 'value' => $email ] ],
] );
if ( is_wp_error( $entries ) ) {
    throw new RuntimeException( $entries->get_error_message() );
}
if ( 'inspect' === $action ) {
    echo wp_json_encode( array_map( function ( $entry ) {
        return array_intersect_key( $entry, array_flip( [ 'id', 'form_id', 'status', '1', '2', '3', '4', '5', '6' ] ) );
    }, $entries ) );
} elseif ( 'cleanup' === $action ) {
    foreach ( $entries as $entry ) {
        GFAPI::delete_entry( $entry['id'] );
    }
    delete_transient( 'wokiee_contact_' . md5( $email ) );
    echo wp_json_encode( [ 'removed' => count( $entries ) ] );
} else {
    throw new RuntimeException( '未知验收操作。' );
}
