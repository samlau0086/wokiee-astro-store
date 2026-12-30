<?php
/**
 * Plugin Name: Wokiee Information Pages
 * Description: 店面内容页与 Gravity Forms 联系表单配置。
 */
defined( 'ABSPATH' ) || exit;

function wokiee_contact_form_id() {
    return absint( get_option( 'wokiee_contact_form_id', 0 ) );
}

function wokiee_return_form_id() {
    return absint( get_option( 'wokiee_return_form_id', 0 ) );
}

// WordPress 与 WooCommerce 的政策入口和后台 View 都使用店面地址。
add_filter( 'page_link', function ( $url, $post_id ) {
    $pages = get_option( 'wokiee_information_pages', [] );
    $slug = array_search( (int) $post_id, array_map( 'intval', $pages ), true );
    if ( false === $slug ) {
        return $url;
    }
    $base = defined( 'WOKIEE_STOREFRONT_URL' ) ? WOKIEE_STOREFRONT_URL : get_option( 'wokiee_storefront_url', home_url() );
    return untrailingslashit( esc_url_raw( $base ) ) . '/' . $slug;
}, 10, 2 );

add_action( 'admin_init', function () {
    register_setting( 'general', 'wokiee_return_form_id', [
        'type' => 'integer', 'sanitize_callback' => 'absint', 'default' => 0,
    ] );
    add_settings_field( 'wokiee_return_form_id', 'Storefront return form', function () {
        $forms = class_exists( 'GFAPI' ) ? GFAPI::get_forms() : [];
        echo '<select name="wokiee_return_form_id"><option value="0">Select a form</option>';
        foreach ( $forms as $form ) {
            printf( '<option value="%d" %s>%s</option>', absint( $form['id'] ),
                selected( wokiee_return_form_id(), $form['id'], false ), esc_html( $form['title'] ) );
        }
        echo '</select>';
    }, 'general' );
    register_setting( 'general', 'wokiee_contact_form_id', [
        'type' => 'integer', 'sanitize_callback' => 'absint', 'default' => 0,
    ] );
    add_settings_field( 'wokiee_contact_form_id', 'Storefront contact form', function () {
        $forms = class_exists( 'GFAPI' ) ? GFAPI::get_forms() : [];
        echo '<select name="wokiee_contact_form_id" id="wokiee_contact_form_id"><option value="0">Select a form</option>';
        foreach ( $forms as $form ) {
            printf( '<option value="%d" %s>%s</option>', absint( $form['id'] ),
                selected( wokiee_contact_form_id(), $form['id'], false ), esc_html( $form['title'] ) );
        }
        echo '</select><p class="description">Contact us uses this Gravity Forms form. Supported fields: Text, Email and Paragraph Text.</p>';
    }, 'general' );
} );

add_action( 'graphql_register_types', function () {
    register_graphql_field( 'RootQuery', 'storefrontInformationPage', [
        'type' => 'Page',
        'args' => [ 'slug' => [ 'type' => [ 'non_null' => 'String' ] ] ],
        'resolve' => function ( $source, $args, $context ) {
            $pages = get_option( 'wokiee_information_pages', [] );
            $id = absint( $pages[ $args['slug'] ] ?? 0 );
            $page = $id ? get_post( $id ) : null;
            if ( ! $page || 'page' !== $page->post_type || 'publish' !== $page->post_status || $page->post_password ) {
                return null;
            }
            return \WPGraphQL\Data\DataSource::resolve_post_object( $id, $context );
        },
    ] );
    if ( ! class_exists( '\WPGraphQL\GF\Data\Factory' ) ) {
        return;
    }
    register_graphql_field( 'RootQuery', 'storefrontNewsletterForm', [
        'type' => 'GfForm',
        'resolve' => function ( $source, $args, $context ) {
            $id = absint( get_option( 'wokiee_newsletter_form_id', 0 ) );
            $form = $id ? GFAPI::get_form( $id ) : false;
            if ( ! $form || empty( $form['is_active'] ) || ! empty( $form['is_trash'] ) ) {
                return null;
            }
            return \WPGraphQL\GF\Data\Factory::resolve_form( $id, $context );
        },
    ] );
    register_graphql_field( 'RootQuery', 'storefrontReturnForm', [
        'type' => 'GfForm',
        'resolve' => function ( $source, $args, $context ) {
            $id = wokiee_return_form_id();
            $form = $id ? GFAPI::get_form( $id ) : false;
            if ( ! $form || empty( $form['is_active'] ) || ! empty( $form['is_trash'] ) ) {
                return null;
            }
            return \WPGraphQL\GF\Data\Factory::resolve_form( $id, $context );
        },
    ] );
    register_graphql_field( 'RootQuery', 'storefrontContactForm', [
        'type' => 'GfForm',
        'resolve' => function ( $source, $args, $context ) {
            $id = wokiee_contact_form_id();
            $form = $id ? GFAPI::get_form( $id ) : false;
            if ( ! $form || empty( $form['is_active'] ) || ! empty( $form['is_trash'] ) ) {
                return null;
            }
            return \WPGraphQL\GF\Data\Factory::resolve_form( $id, $context );
        },
    ] );
} );

// 即使直接调用公开 GraphQL，也沿用相同的提交频率限制。
add_filter( 'gform_validation', function ( $result ) {
    if ( ! in_array( (int) $result['form']['id'], [ wokiee_contact_form_id(), wokiee_return_form_id() ], true ) ) {
        return $result;
    }
    foreach ( $result['form']['fields'] as $field ) {
        if ( 'email' !== $field->type ) {
            continue;
        }
        $email = strtolower( trim( (string) rgpost( 'input_' . $field->id ) ) );
        if ( $email && get_transient( 'wokiee_contact_' . md5( $email ) ) ) {
            $result['is_valid'] = false;
            $field->failed_validation = true;
            $field->validation_message = 'Please wait one minute before sending another message.';
        }
    }
    return $result;
} );
add_action( 'gform_after_submission', function ( $entry, $form ) {
    if ( ! in_array( (int) $form['id'], [ wokiee_contact_form_id(), wokiee_return_form_id() ], true ) ) {
        return;
    }
    foreach ( $form['fields'] as $field ) {
        if ( 'email' === $field->type && ! empty( $entry[ $field->id ] ) ) {
            set_transient( 'wokiee_contact_' . md5( strtolower( trim( $entry[ $field->id ] ) ) ), 1, MINUTE_IN_SECONDS );
        }
    }
}, 10, 2 );
