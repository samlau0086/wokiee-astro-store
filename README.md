# Wokiee 商店前端

使用 Astro 4、Tailwind CSS、WordPress、WooCommerce 和 WPGraphQL 的店面。

## 本地运行

```powershell
npm install
npm run dev
```

默认端口为 4321。如果端口已占用，可以运行 `npm run dev -- --port 4322`。

- `/` 为首页，商品与分类来自 WordPress。
- `/shop` 为商品目录，支持关键词搜索、分类筛选和下一页。
- `/product-category/{slug}` 为独立类目页，Shop 选择类目后自动跳转，首页类目图片也直接链接到此页。旧 `/shop?category={ID}` 地址自动跳转并保留关键词。
- 类目页按该类目的全部商品生成属性选项与计数，支持属性多选、价格区间、库存、搜索和价格或名称排序，每页 24 件。筛选状态保存在 URL，可刷新或分享，Clear all 清除筛选。不同属性取交集，同一属性多选取并集，可变商品按同一个变体组合校验属性、价格和库存。
- 类目名称与描述来自 WordPress。桌面端左侧筛选、右侧商品网格，手机端筛选区域默认收起，可点击展开。筛选计数显示类目原始商品数量，包含缺货规格。
- `/product/{slug}` 为商品详情，支持简单商品和可变商品。
- `/cart` 为购物车。
- 原 `/product-variable` 地址跳转到商品目录。

## 后端配置

本机 WordPress 位于 `C:\Users\samla\Local Sites\store\app\public`，GraphQL 地址为 `https://store.local/graphql`。

`.env` 中配置服务端使用的端点。该配置不会注入浏览器。

```dotenv
WORDPRESS_GRAPHQL_URL=https://store.local/graphql
```

后端需要启用 WooCommerce、WPGraphQL、WPGraphQL for WooCommerce。此项目的 `wordpress/wokiee-storefront.php` 已安装到本机 WordPress 的 `wp-content/mu-plugins/wokiee-storefront.php`，自动加载，提供以下功能。

- 从 WooCommerce 读取 `storefrontCurrency`。
- 启用 WooGraphQL 的 `customer.checkoutUrl`，转交游客购物车会话。
- 安装 WPGraphQL Smart Cache 时，购物车、Customer 查询和携带 WooGraphQL 会话头的请求跳过公共结果缓存，避免加购后读取过期的空购物车。
- 为 `ProductVariation` 提供 `storefrontGallery`，按 Primary 主图、Variation gallery 其余图片的顺序返回原图、缩略图和替代文本，重复图片去重。读取 WooCommerce 原生图库 API，后台重新排序或替换 Primary 后，下次访问商品详情即可读取新配置。

迁移到其他 WordPress 时，将该 PHP 文件安装到目标站点的 `wp-content/mu-plugins/`。修改项目内的插件副本后，需要同步安装目录中的副本。

商品在 WooCommerce 后台维护。只显示对游客可见的商品，商品图片、描述、价格、分类、库存和规格从后端读取。空商品库会显示空状态。公开查询无需管理员密码或 WooCommerce REST API 密钥，也无需开启公开 GraphQL introspection。

## 数据与购物流程

Astro 使用 Node adapter 进行服务端渲染，每次页面请求读取后端数据。浏览器通过同源 `/api/cart` 调用购物车接口，WooGraphQL 会话保存在 HttpOnly Cookie 中。

- 简单商品可以从列表或详情页加入购物车。
- 可变商品默认选择按后台顺序排列的第一个可购买完整规格组合，选中后更新价格；售罄规格显示禁用状态，支持键盘选择。规格价格及库存来自 WooCommerce。
- 配置专属图片的变体使用横向平铺、可换行的 Primary 缩略图作为选择项。缩略图框为 80×80 的正方形，图片按框内高度等比缩放并居中裁切，填满框内区域。选中项显示黑色细边框，颜色名称显示在上方标题中。图片下方隐藏名称，同时保留单选项的无障碍名称和悬停提示。进入页面时默认选中第一个可购买规格，同步显示对应图库的 Primary，左侧缩略图可继续切换细节图。没有专属图片的变体使用父商品图库。变体图库仅在详情查询中加载。
- 多属性商品按 Color、Size 等属性分组选择，显示各组当前值。按图库在属性值之间的对应关系识别图片属性，文字属性使用平铺按钮和黑色选中态。选择图片属性时切换整套图库，切换文字尺码时保留当前细节图。只有完整且可购买的组合才能加购，更换颜色时会清除在新颜色中缺货的尺码。价格与加购 ID 按真实 WooCommerce 组合变体匹配。
- 商品详情采用左侧大图与桌面竖排缩略图、右侧购买信息的布局，手机端缩略图横排。支持图片选中状态、数量加减、折叠描述与属性详情，下方展示后台其他商品。
- 商品图库包含多张图片时，桌面端鼠标悬停主图可显示上一张和下一张按钮，键盘聚焦时也会显示；手机端可在主图左右滑动。切换会同步缩略图选中状态，并按当前商品或变体图库循环浏览。
- 购物车支持增减数量、移除商品、应用和移除优惠码。
- 购物车抽屉、数量角标、购物车页面共用后端会话。
- 金额、折扣和库存校验由 WooCommerce 计算。
- 结账通过 WooGraphQL 签发的地址转到 WordPress `/checkout/`，使用 WooCommerce 配置的支付、配送、地址、税费和订单功能。
- 外部商品详情提供外部购买链接。组合商品目前提示用户选择独立商品。

原模板的首页品牌文案、底部信息及部分展示导航仍需按实际商店内容调整。账户、订单管理和付款页面由 WordPress 承载。

## 商品提问

商品详情的 **Ask a Question** 打开提问抽屉，顾客可填写姓名、邮箱、可选电话和问题。提交后，工单关联当前商品，顾客可以在抽屉内看到提交结果。

将 [wokiee-product-questions.php](wordpress/wokiee-product-questions.php) 安装到 WordPress 的 `wp-content/mu-plugins/`，修改项目副本后同步该文件。本机使用相同路径。前端通过同源接口转发至 WordPress REST API，REST 地址由 `WORDPRESS_GRAPHQL_URL` 推导，要求 GraphQL 路径以 `/graphql` 结尾。

具有 `manage_woocommerce` 权限的人员可在 **WooCommerce → Product Questions** 查看、按状态筛选和管理工单，查看顾客信息、原问题及回复历史，标记 Open 或 Closed，并直接发送邮件。邮件包含回复内容、商品名称和原问题，通过 WordPress `wp_mail` 及网站配置的邮件服务发送。发送成功表示邮件已交给邮件服务，实际投递取决于邮件服务配置。发送失败时后台保留回复草稿一小时。顾客通过邮箱继续回复时，邮件不会自动写回工单。

提问数据保存在 WordPress 私有内容中，提交接口验证商品及输入，并对相同邮箱设置一分钟间隔。请在生产环境配置并验证 WordPress 邮件服务。

## 商品信息折叠项

商品编辑页的 **Product Information Sections** 可为每件商品维护独立的折叠项。点击 **Add section** 添加，拖动行调整顺序，通过行操作删除。每行填写标题和描述，并从 Icon 下拉菜单选择图标。保存商品后前端按该顺序显示，未填写的商品不显示额外项目，原有商品描述和属性详情继续显示。描述支持换行。

本机示例商品 `sample-color-size-sneakers` 已添加 Features、Material 和 Care 演示项，内容需要在实际销售前替换为真实商品信息。

图标使用随前端安装的 Lucide 图标。下拉菜单包含 Features、Material、Care、Shipping、Returns、Warranty 等常用图标，也可选择 No icon。需要更多图标时，在 [acf-product-accordions.json](wordpress/acf-product-accordions.json) 的 Icon `choices` 增加值，并在 [商品详情页](src/pages/product/[slug].astro) 的 `informationIcons` 中以相同值映射 `@lucide/astro` 导出的图标组件，再更新后台字段配置并重新部署前端。

本机已安装字段组。其他站点需启用 ACF Pro、WPGraphQL 和 WPGraphQL for ACF，在 **ACF → 工具 → 导入** 选择 [acf-product-accordions.json](wordpress/acf-product-accordions.json)。导入同 key 配置会更新已有字段组，已有自定义修改时请先核对。也可沿用下方尺码指南部分的 Local PHP 环境，将脚本改为 `scripts/setup-product-accordions.php` 安装，该脚本保留已存在的同 key 配置。

## 尺码指南

本机已安装尺码指南配置并创建英文演示内容，两件示例鞋款 `sample-color-size-sneakers` 和 `sample-gallery-sneakers` 共用同一份指南。表中尺寸为演示值，正式使用前应换成实际测量数据。

### 后台配置导入

依赖 ACF（本机使用 ACF Pro）、WPGraphQL 和 WPGraphQL for ACF。在其他站点安装时，进入 WordPress 后台的 **ACF → 工具 → 导入**，选择 [acf-size-guides.json](wordpress/acf-size-guides.json)，点击导入，一次导入以下两项。

| 配置 | 用途 |
| --- | --- |
| `size_guide` 内容类型 | 后台 Size Guides 菜单，支持标题、区块编辑器、修订和 GraphQL |
| Product Size Guide 字段组 | 商品编辑页可选的 `size_guide` Post Object 字段，单选已发布指南 |

配置文件包含固定的 ACF key 和 GraphQL 名称，前端依赖这些名称。ACF 后台再次导入会更新同 key 的配置，因此已自行修改配置时应先核对差异。

也可以沿用本 README 的 Local PHP 运行环境执行安装脚本。此脚本通过 ACF 原生导入 API 安装，重复运行保留已存在的配置和商品关联。

```powershell
$env:WORDPRESS_PATH="C:/Users/samla/Local Sites/store/app/public"
& "$env:APPDATA/Local/lightning-services/php-8.4.27+0/bin/win64/php.exe" `
  -c "$env:APPDATA/Local/run/c33RNfGNS/conf/php/php.ini" `
  -d mysqli.default_port=10034 scripts/setup-size-guides.php --sample
```

`--sample` 创建演示鞋类指南并关联上述两件已有示例商品。省略该参数只安装配置。JSON 文件只包含配置，指南正文与商品关联由后台维护或示例脚本创建。

### 日常维护

1. 在 **Size Guides → Add Size Guide** 新建指南，在区块编辑器中添加标题、表格、测量说明和图片，然后发布。
2. 编辑商品，在 **Product Size Guide → Size Guide** 选择指南并更新商品。多个商品可以选择同一份指南。
3. 修改共用指南正文后，关联商品下次加载时读取更新内容。清空商品关联即可隐藏入口。

商品详情通过 WPGraphQL for ACF 的 `productSizeGuide.sizeGuide.node` 读取 `SizeGuide` 标题与已渲染正文，仅详情查询加载指南。没有关联、正文为空或指南未发布时隐藏 Size Guide 按钮。列表查询不加载尺码表。

前端按钮位于规格区域上方，打开右侧 520px 抽屉，手机端铺满屏幕。支持 Esc、关闭按钮、桌面遮罩关闭、焦点循环与关闭后返回触发按钮。正文可纵向滚动，宽表格在容器内横向滚动。

`node scripts/verify-size-guides.mjs` 验证共享关联、未配置入口隐藏、五种屏宽、键盘操作、关闭行为和规格保持，截图写入 `.astro/size-guide-{宽度}.png`。沿用上述 PHP 环境执行 `scripts/verify-size-guide-visibility.php`，验证游客只能读取已发布指南。该脚本会创建独立临时商品和指南，完成后清理。

## 验收示例商品

本机已导入并保留 8 件示例商品，名称带“(Sample)”，SKU 以 `WOKIEE-SAMPLE-` 开头。商品文案与前端默认使用英文。分类为 Tops、Bottoms、Shoes 和 Accessories，包含 6 件简单商品、2 件可变商品、6 个尺码变体、2 件促销商品。太阳镜整体缺货，牛仔裤的 32 码缺货。

商品主图来自 Unsplash，已导入 WordPress 媒体库，来源地址记录在附件描述中。图片和商品描述用于演示，商品后台可继续编辑。示例商品可以在前端 `/shop` 浏览，在 WordPress `/wp-admin/edit.php?post_type=product` 管理。

`scripts/seed-sample-products.php` 使用 WooCommerce 商品 API 创建数据，商品元数据标记为 `_wokiee_sample_product=1`。脚本按 SKU 识别已有商品，重复执行会保留已发布商品及其后台修改；图片按来源标记复用。中断后再次运行会继续完成未发布的示例商品，同一安装目录的并发运行通过文件锁阻止。

```powershell
$env:WORDPRESS_PATH="C:/Users/samla/Local Sites/store/app/public"
& "$env:APPDATA/Local/lightning-services/php-8.4.27+0/bin/win64/php.exe" `
  -c "$env:APPDATA/Local/run/c33RNfGNS/conf/php/php.ini" `
  -d mysqli.default_port=10034 scripts/seed-sample-products.php
```

上述 PHP 路径、站点 ID 和数据库端口对应本机 Local 环境。导入新图片时需要联网。

示例商品包含英文演示属性 Color、Material、Style，牛仔裤另有 Fit，配饰另有 Product type，手表另有 Movement 和 Strap material。这些值用于筛选验收，属于演示数据。已有示例商品可在上述命令末尾追加 `--add-attributes` 补充缺少的属性，重复执行保留已有同名属性及尺码变体。例如在 Accessories 类目选择 Color 的 Black 会显示两件商品，再勾选 In stock 会剩下一件，选择 Movement 的 Quartz 会显示手表。

另有一件图片变体示例 Sneaker Edit (Sample)，地址为 `/product/sample-gallery-sneakers`，归属 Shoes，SKU 为 `WOKIEE-SAMPLE-GALLERY-SNEAKERS`。Red 和 Black 两个变体各有一张 Primary 和两张细节图，价格分别为 299、359，金额使用后台币种。图片复用现有示例鞋图，四张细节图由原图局部裁切生成并存入媒体库。可在 WooCommerce 商品编辑页的 Variations → Variation gallery 中管理，各变体的第一张图为 Primary。

使用上述 Local PHP、php.ini、数据库端口和 `WORDPRESS_PATH` 配置，将命令的脚本路径改为 `scripts/seed-gallery-product.php` 可创建此商品。脚本使用 WooCommerce 原生 `set_image_id()` 和 `set_gallery_image_ids()` 保存图库，按独立 SKU 与元数据识别示例商品，重复执行复用已发布商品，中断后可继续完成草稿。原有 8 件基础示例与此商品合计 9 件。

`/product/sample-color-size-sneakers` 为新增的 Sneaker Fit (Sample)，位于 Variation Samples 类目，包含 Red、Black 两种颜色和 EU 36–41 六个尺码，共 12 个独立价格和库存的组合变体。Black / 40 缺货，41 码在对应颜色基础价格上增加 20，Red 基础价格 299，Black 基础价格 359，币种来自后台。两种颜色各复用上一件示例的 Primary 和两张细节图，在该颜色的 36 码组合上保存图库，其余十个尺码组合的主图与图库为空，前端按颜色共用图库。颜色图片仅显示两项，尺码仅显示六个文字按钮。

将上述导入命令中的脚本替换为 `scripts/seed-mixed-variation-product.php` 可创建此商品。脚本按独立 SKU 与 `_wokiee_mixed_sample` 标记识别数据，重复执行保留已发布商品及后台编辑，复用现有媒体。全部示例合计 10 件。此商品采用鞋类和 EU 尺码，用于验收参考图中的图片与文字分组交互。

## 构建与部署

```powershell
npm run build
$env:HOST="127.0.0.1"
$env:PORT="4322"
node dist/server/entry.mjs
```

构建产物使用 Node 服务运行。生产环境通过 HTTPS 提供前端服务，购物车 Cookie 在生产模式使用 Secure。部署环境需要能够访问 WordPress 的 GraphQL 地址并信任其 TLS 证书。本地开发使用 Local 的 `store.local` 证书，Node 保留 TLS 证书校验。运行时的 `WORDPRESS_GRAPHQL_URL` 优先于构建时配置。

## 验证

`npm run build` 验证 Astro 构建。`npm run verify:integration` 使用 Playwright 和已安装的 Microsoft Edge 进行端到端验证，Playwright 已列入开发依赖。

运行前端服务后，可执行 `node scripts/verify-categories.mjs` 验证类目页。此脚本依赖上述 8 件示例商品及其价格、库存和尺码，覆盖 Shop 切换跳转、旧地址兼容、属性多选、同一变体价格库存匹配、排序、筛选状态保持、清除筛选、404、加购，以及 1440、1044、768、390、320 像素宽度的布局和图片加载。测试使用独立游客会话，并在 `.astro/` 保存各宽度截图。

类目测试同时依赖新增的图片变体示例，因此 Shoes 预期为 3 件。`node scripts/verify-variation-gallery.mjs` 专项检查两套图库的 Primary 顺序、五种屏宽的变体图片选择和图库替换、细节图切换、价格、原有尺码变体的图片回退及售罄禁用、选中变体加购和购物车会话保持，截图写入 `.astro/variation-gallery-{宽度}.png`。

`node scripts/verify-mixed-variations.mjs` 验证新增的颜色与尺码组合商品，覆盖后台仅两个组合保存图库、其他尺码图库为空、五种屏宽的分组展示、文字选项保持细节图、颜色切换与无效尺码清理、价格与真实 SKU 匹配、键盘操作、缺货禁用、加购及购物车会话，截图写入 `.astro/mixed-variations-{宽度}.png`。

测试数据由 `scripts/fixtures.php` 通过 WooCommerce API 创建，带有 `_wokiee_test_fixture` 标记。该脚本需要 PHP 的 WordPress 扩展及本机数据库配置。通过环境变量 `WORDPRESS_PATH` 指定 WordPress 根目录。

```powershell
# 使用 Local 对应的 PHP、php.ini 和 MySQL 端口执行
php scripts/fixtures.php create
# 将上一步输出的优惠码填入环境变量
$env:TEST_COUPON="测试优惠码"
$env:STOREFRONT_URL="http://127.0.0.1:4322"
node scripts/verify-storefront.mjs
# 仅传入本次创建的商品、变体和优惠码 ID，脚本仅删除带测试标记的记录
php scripts/fixtures.php cleanup 商品ID 变体ID 优惠码ID
```

测试覆盖商品与规格、加购、数量修改、优惠码、刷新保持、结账会话、移除商品、空结果、404、会话隔离、请求来源校验以及桌面和移动端横向溢出检查。

本机 WooCommerce 原先启用了“即将上线”模式，本次对接已将 `woocommerce_coming_soon` 设置为 `no`，使游客可以进入结账页。支付方式目前未启用，需要按实际商店需求在 WooCommerce 后台配置。端到端测试覆盖结账页的购物车展示，实际订单与付款验证需要先配置支付方式。

当前依赖审计报告 7 项问题，其中 2 项 critical、4 项 high、1 项 moderate，涉及 Astro 4 及其依赖。修复方案包含核心依赖跨大版本升级，需要单独进行兼容性验证。此任务保留现有 Astro 主版本。
