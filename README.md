# Wokiee 商店前端

使用 Astro 4、Tailwind CSS、WordPress、WooCommerce 和 WPGraphQL 的店面。

## 多语言与多币种

前端提供 English、Italiano、Français、Deutsch 和 العربية 语言选项。语言菜单使用服务端链接，并保存 `wokiee-language` 和 `wp-wpml_current_language` Cookie。公开页面的语言由 URL 决定，无前缀地址始终为英语，`/en/`、尾斜杠变体和旧 `?lang=` 地址以 301 规范化。API 继续支持语言参数与 Cookie。现有字典在服务端输出部分导航及界面译文，信息页正文和完整操作文案等仍需补齐。GraphQL 调用传入 Cookie 对象时会透传语言与币种 Cookie，商品公开查询也传递当前语言与币种，并使用独立缓存。商品翻译和价格切换的实际结果取决于后台 WPML 配置，仍需在部署站点验收。

博客列表、分类筛选和推荐文章通过 WPML GraphQL 的 `where.language` 按当前语言查询，文章详情通过 `translations` 关联读取目标语言的已发布、无密码文章。语言菜单使用译文 slug，访问 `/fr/blog/英文-slug` 时会以 302 转到法语译文地址，并保留查询参数。没有公开译文时，列表省略该文章，详情返回 404。`src/lib/i18n.ts` 的 `wpmlCode` 对应后台实际语言代码，本机英语为 `en-us`，前端英语路径仍使用无前缀地址。迁移时应核对后台语言代码。

博客列表跨语言切换时清除当前分类与分页游标，进入目标语言的博客首页，保留其他查询参数及浏览器锚点。当前语言的列表链接继续保留原有筛选与分页。

构建后运行 `node scripts/verify-blog-retry.mjs`，验证博客请求重试、语言参数、译文正文、双向 slug 跳转、浏览器菜单切换、查询参数及锚点保持，以及缺失、草稿和密码保护译文的处理。测试使用模拟后台与 Edge，不修改 WordPress 内容。

非英语语言使用路径前缀，例如法语页面为 `/fr/`、`/fr/shop`、`/fr/product-category/{slug}`。英文保留根路径。`astro.config.mjs` 显式配置 i18n 手动路由，`src/pages/[locale]/[...path].astro` 提供语言入口，确保生产 Node adapter 匹配路由并发送语言 Cookie。服务端 middleware 将 URL 语言存入请求 locals，移除前缀后复用现有 Astro 页面，再通过 parse5 解析 HTML，为站内导航、表单和下拉跳转输出本地化路径。语言菜单保留各目标语言链接，文章使用真实译文 slug。阿拉伯语输出 `dir="rtl"`。HTML 响应采用 `private, no-store` 与 `Vary: Cookie`，公开内容文件缓存仍按语言与币种分别复用。首次增加 middleware 后，旧开发进程可能仍缓存无 middleware 的状态，需要重新加载配置或重启开发服务。

国家菜单会把 WPML WooCommerce Multilingual 使用的 `wcml_client_currency` Cookie 设置为对应币种。目前提供 USD 和 EUR 选项，商品目录、购物车和结账沿用 WooCommerce/WPML 返回的金额和币种。部署站点需要启用 WPML Multilingual CMS、WooCommerce Multilingual、WPML String Translation、WPML GraphQL 及其依赖，并在 WPML 后台配置可用语言和币种。

## 本地运行

```powershell
npm install
npm run dev
```

默认端口为 4321。如果端口已占用，可以运行 `npm run dev -- --port 4322`。

- `/` 为首页，商品与分类来自 WordPress。
- 店面界面文字最小字号为 16px，覆盖导航、商品、筛选、账户、博客、表单和弹窗。购物车图标上的数量气泡使用 12px 字号。
- 页面主体、页头、页脚及大型菜单共用最大 1600px 的外层容器，桌面水平内边距为 24px，较窄屏幕为 16px。文章正文和账户表单保留适合阅读与填写的内部宽度。
- 除 checkout 外，所有页面通过 `BaseLayout.astro` 在页脚前统一展示 `TrustBadges.astro` 服务区域，包含配送信息、退货咨询和支付信息三项。配送费用由结账地址和后台配置确定，退货咨询指向现有政策页。桌面采用三栏与竖向分隔线，手机端纵向排列，详情链接分别进入 Shipping & Returns 和 Payment 页面。
- 桌面页头在宽屏展示联系电话、营业时间和搜索框，在较窄屏幕使用搜索图标以保持导航清晰，顶部社交媒体图标与文字比例一致。
- 宽屏 Header 的联系入口显示 WhatsApp `+86 186 8218 8709`，点击图标、号码或营业时间会在新标签页打开 WhatsApp 聊天链接。右侧箭头控制下拉，悬停也可展开。下拉包含 WhatsApp 链接、二维码、社媒图标及客服邮箱。`STORE_SUPPORT_EMAIL` 未配置或留空时沿用示例邮箱 `support@yourstore.com`，填写有效邮箱后覆盖，非空但格式无效时隐藏邮箱；`STORE_TIKTOK_URL`、`STORE_INSTAGRAM_URL`、`STORE_YOUTUBE_URL` 可覆盖社媒链接，未配置、留空或无效时沿用对应平台首页。默认邮箱为示例地址，社媒默认链接为平台首页，正式使用前需填写商家真实资料。二维码位于 `public/images/whatsapp-86qr.webp`，菜单支持键盘及 Escape 关闭。现有电话、营业时间和品牌主体仍需商家签收。
- 桌面和移动端主菜单显示 Home、Shop、Blog、About us、Contact us。About us 和 Contact us 从顶部栏移至主菜单，顶部栏链接为 Shipping & Returns、Payment、Warranty。桌面 Shop 的箭头可展开大型菜单，支持鼠标悬停、点击及键盘操作，背景横贯视口，内容居中排列。移动端保留独立的账户与语言设置区域。
- 768px 以下显示底部固定导航，依次为 Home、Shop、Account、Wishlist、Cart，顶部隐藏 Account 和 Wishlist 图标。Home 和 Shop 跳转页面，Account 复用账户菜单并在底栏上方向上展开，Wishlist 和 Cart 打开现有抽屉并同步数量角标。底栏采用参考图的紧凑图标与 12px 标签，兼容手机安全区域，商品页固定加购按钮位于底栏上方，结账页隐藏底栏。`node scripts/verify-mobile-nav.mjs` 验证导航顺序、顶部图标显隐、账户菜单、抽屉交互及响应式布局。
- `/shop` 为全部商品目录，与类目页共用布局及筛选组件，支持关键词、属性、价格、库存、排序和数字分页。
- `/product-category/{slug}` 为独立类目页，Shop 选择类目后自动跳转，首页类目图片也直接链接到此页。旧 `/shop?category={ID}` 地址自动跳转并保留关键词。
- 类目页在 Header 下方显示由 WooCommerce 类目图片提供背景的 Hero 区域，标题与后台类目描述叠加在图片上，面包屑移动到 Hero 下方。未配置类目图片时仍保留纯色 Hero 背景和标题。
- 类目页按该类目的全部商品生成属性选项与计数，支持属性多选、价格区间、库存、搜索和价格或名称排序，每页 24 件。筛选状态保存在 URL，可刷新或分享，Clear all 清除筛选。不同属性取交集，同一属性多选取并集，可变商品按同一个变体组合校验属性、价格和库存。
- 类目名称与描述来自 WordPress。桌面端左侧筛选、右侧商品网格，Shop 与类目页共用侧栏宽度，1200px 及以上屏幕为 280px，768–1199px 屏幕为 240px，对应栏间距为 28px 和 24px。手机端 Filter 按钮与 Sort by 并排位于商品数量原位置，筛选区域默认收起，点击后以模态弹层显示，可从顶部关闭。筛选计数显示类目原始商品数量，包含缺货规格。
- 侧栏 Category 使用列表导航，显示圆形选择标识和右对齐的后台商品数量，当前类目为黑底白勾。点击其他类目直接跳转对应独立页面，All categories 返回 Shop。Availability 使用相同的浅灰圆形未选态与黑底白勾选中态，保留原生 checkbox、多选和键盘操作。两个区域支持标题右侧加减图标展开、收起，手机端位于 Filters 内。
- Shop 和类目页底部使用 `ProductPagination.astro` 数字分页，顶部细分隔线、居中页码、浅灰圆形当前页及左右箭头。超过可见范围显示省略号，首尾页隐藏对应方向箭头，单页或空结果隐藏分页。每页 24 件，跳页保留重复属性参数、库存、价格、关键词和排序，筛选后回到第一页。Shop 的属性、价格和库存筛选范围为全部商品。

`node scripts/verify-pagination.mjs` 在构建后使用临时模拟后台的 240 件商品验证类目分页，覆盖 1440、390、320 像素宽度、数字与箭头跳转、重复属性筛选参数保持、单页及空结果隐藏、超出范围页码处理。同时在 1440、1044、390、320 像素宽度验证类目选中态、All categories 链接、库存筛选提交与选中样式、区域折叠和横向溢出。脚本不写入真实后台，截图保存到 `.astro/pagination-{宽度}.png` 和 `.astro/category-choices-{宽度}.png`。
- Shop 和类目页的公开 Catalog、CategoryInfo 查询在连接重置、网络超时或 HTTP 502/503/504 时等待 200 毫秒后重试一次。每次请求超时为 20 秒，持续故障仍返回 503，类目页在服务端记录 slug 与具体错误。此重试仅用于明确启用的匿名只读查询，购物车写入和会话请求沿用原有单次调用。`src/lib/graphql-request.ts` 维护传输策略，`node --experimental-strip-types scripts/verify-graphql-retry.mjs` 验证断连恢复、503 恢复、次数上限及错误边界。
- `/product/{slug}` 为商品详情，支持简单商品和可变商品。
- 全站需要面包屑的商品、类目、博客、账户和信息页共用 `Breadcrumb.astro`，使用实心 Home 图标、浅灰竖线与文字。类目页和信息页的面包屑位于 Hero 区域底部，其他页面保留对应内容区位置。手机端长名称自动换行，首页图标保留英文无障碍名称与键盘焦点样式。
- `/cart` 为购物车，按商品、数量和金额分列展示，并显示当前配送区域的免运费进度。顾客可编辑订单备注、应用优惠码并查看订单金额，条款默认勾选，取消勾选会禁用结账按钮。移动端结账按钮固定在底部导航上方。购物车备注在当前标签页暂存，并带入 Astro checkout 的订单备注。
- `/checkout` 为 Astro 四步结账页，提供商品与金额复核、配送地址、WooCommerce 配送方式、支付方式及订单确认。初始化和异步操作按当前步骤展示 skeleton loading，与正式内容共用 1160px 最大宽度及左右边界。查询提示使用持续旋转的小型指示器与文字，系统开启减少动态效果时仍保持旋转；骨架屏脉冲动画遵循减少动态效果设置。
- Checkout 的 Cart、Delivery、Payment 和 Review 步骤均可展开优惠码入口，成功和错误提示显示在优惠码区域内。应用或移除 WooCommerce 优惠码后更新购物车金额与配送方式，Review 步骤重新加载支付控件。
- Checkout 的购物车与确认页金额摘要始终显示 Shipping，包含零运费，名称与 Mini Cart 一致。金额读取 WooCommerce Store API 返回的运费，切换配送方式后同步更新。
- 移动端 checkout 隐藏面包屑、页面标题和各步骤的 Step 提示，步骤进度栏吸附在页头下方，各步骤操作按钮固定在屏幕底部，适配底部安全区域。支付服务商提供的付款控件保留在确认页付款区域。
- 配送地址确认后，如果 WooCommerce 未返回可用配送方式，Delivery method 区域显示提示，可修改地址或重试。配送方式及费用由 WooCommerce 的配送区域配置决定。
- 再次进入 Delivery 时，已回填的地址通过表单校验后自动查询配送方式和运费。点击继续时保存地址并校验所选配送方式。
- 已保存的配送地址在结账页以地址卡展示，卡片包含该地址的电话号码，可选择、编辑、删除或新增地址。登录顾客使用账户地址簿，游客地址保存在当前浏览器。切换或保存地址后重新查询配送报价。
- 配送地址表单中，Postal code 与 Company 在桌面端并排显示于 First name、Last name 上方，480px 及以下沿用单列顺序。
- Checkout 表单的必填字段标签显示红色星号，标记跟随输入控件的原生必填状态，国家切换后省份标记同步更新。
- Phone number 为必填项，标签显示红色星号，号码为空时会阻止继续结账并聚焦号码输入框。
- Email 未预填时直接显示输入框及保存对勾；已有邮箱时以文字显示，编辑按钮展开行内输入框及保存、取消按钮。保存前校验邮箱，取消恢复原值；输入框保留在 DOM 中供编辑，避免聚焦时重建表单节点。
- 配送电话号码支持独立选择国际区号，选中项和下拉选项仅显示国旗与区号，支持按国家名称、国家代码或区号搜索。号码为空时随配送国家自动调整，已有号码时保留所选区号。区号数据由 `libphonenumber-js` 提供，旧有本地格式号码在未修改时保持原样。
- 配送方式均收费且当前配送区域存在尚未达到的免邮金额门槛时，Delivery method 显示距离免邮还需消费的金额。金额复用购物车免邮计算，并随配送地址和购物车更新。
- 结账步骤同步 URL 查询参数 `?step=cart`、`?step=delivery`、`?step=payment`、`?step=review`，下单成功后为 `?step=complete`。Mini Cart 与 Cart 的结账入口直接进入 delivery，页面保留返回 cart 步骤按钮。已加载页面内的前进、后退即时切换步骤。刷新配送页会回填地址，直接访问 payment 或刷新 review 时重新校验地址和配送，进入支付方式选择；缺少有效信息时回到 delivery，成功状态仅在订单提交成功后展示。
- 各 checkout 步骤的内容区域共用相同最大宽度和左右边界。确认页采用付款与配送信息主列、商品及金额摘要侧栏，移动端纵向排列。信用卡托管输入框位于付款主列，金额摘要包含 WooCommerce 返回的税费。
- Review 确认页的 Delivery 地址摘要在邮箱上方显示配送电话号码，未填写电话时自动省略该行。
- 下单成功页的 Track your order 按钮进入 `/order-tracking` 并预填本次订单号。游客查单表单自动读取当前浏览器保存的 checkout 账单邮箱，顾客可修改后提交查询。已登录顾客仍可从账户菜单进入订单列表。
- Checkout 中游客填写的配送地址、账单地址、邮箱和电话自动保存至当前浏览器的 localStorage，下次访问自动回填。已登录顾客读取账户默认地址，确认配送地址时保存到账户地址簿并设为对应默认地址，复用已有相同地址。游客本地地址与账户地址独立，浏览器禁止存储时显示提示。地址保存沿用账户接口的身份验证和地址簿版本检查。
- Checkout 的配送及账单地址国家、省份选项复用账户地址页的搜索下拉组件，支持名称或代码搜索、键盘选择和触屏操作。配送国家、账单国家及电话区号复用账户页的国家排序规则，依次优先显示美国、加拿大、法国、德国、西班牙、意大利，其余国家按英文名称排序。国家变化时刷新省份选项，无省份选项的国家继续手动填写省份；回填及提交使用后台对应代码。
- 商品卡加购期间，按钮内购物袋图标前显示加载动画，当前卡片保持展开且按钮持续可见。商品详情页的主按钮和移动端固定按钮也在加购期间显示相同动画。Header 购物车图标前同步显示请求状态，请求完成或失败后恢复。
- `/blog` 为博客列表，`/blog/{slug}` 为文章详情，内容来自 WordPress「文章」。两类页面的面包屑与页头之间保留顶部留白，桌面端为 32px，767px 及以下屏幕为 24px。
- 原 `/product-variable` 地址跳转到商品目录。

## Google Tag Manager

全站公共布局 `src/layouts/BaseLayout.astro` 加载一个 GTM Web 容器，覆盖信息页、商品页、购物车、结账和多语言入口。容器脚本位于 `<head>` 开头，无 JavaScript 的备用 iframe 位于 `<body>` 开头。

在 `.env` 或部署环境中填写实际容器 ID。

```dotenv
GTM_CONTAINER_ID=GTM-AB12CDE3
```

上面的 ID 为格式示例，请替换为 GTM 后台创建的 Web 容器 ID。留空或格式不符合 `GTM-` 加大写字母、数字时关闭加载。运行时环境变量优先于构建时配置，可用空字符串覆盖并关闭构建时的容器。修改 `.env` 后重启开发服务，部署时修改 Node 进程环境并重启，或重新构建部署。容器 ID 会出现在网页中，属于公开配置。

GA4 通过 GTM 配置。创建 GA4 媒体资源及 Web 数据流后，在 GTM 添加 Google tag，填写数据流的 `G-...` 测量 ID，触发器选择 `Initialization - All Pages`。使用 GTM Preview / Tag Assistant 和 GA4 DebugView 验证后发布容器。前端的 Google 标签入口统一由 GTM 管理，避免重复安装相同数据流导致重复统计。

本次接入范围为 GTM 容器加载。GA4 报表采集依赖容器内的 Google tag 配置与发布，商品浏览、加购和购买等电商事件需要另行实现业务数据层及事件标签。目前尚未配置 Meta Pixel、TikTok Pixel 和 Bing UET，后续可在同一 GTM 容器中管理。

当前项目没有 Cookie 同意管理组件。需要基于用户同意触发统计时，可在 GTM 的 Consent Initialization 阶段接入 CMP，并配置 Consent Mode 和标签同意检查。启用真实容器前需完成对应的同意配置与验证。

## 后端配置

本机 WordPress 位于 `C:\Users\samla\Local Sites\store\app\public`，GraphQL 地址为 `https://store.local/graphql`。

`.env` 中配置服务端使用的端点。该配置不会注入浏览器。

```dotenv
WORDPRESS_GRAPHQL_URL=https://store.local/graphql
```

后端需要启用 WooCommerce、WPGraphQL、WPGraphQL for WooCommerce。此项目的 `wordpress/wokiee-storefront.php` 已安装到本机 WordPress 的 `wp-content/mu-plugins/wokiee-storefront.php`，自动加载，提供以下功能。

- 从 WooCommerce 读取 `storefrontCurrency`。
- 内网、回环及空 IP 的 WooCommerce 定位采用商店默认国家，避免 WPML 多币种初始化反复请求外部 IP 定位服务。已有国家信息保留，公网 IP 沿用原定位流程。
- 启用 WooGraphQL 的 `customer.checkoutUrl`，转交游客购物车会话。
- 提供 Store API checkout 所需的购物车令牌 GraphQL 字段，令牌由 Astro 服务端读取并存入 HttpOnly Cookie。
- 安装 WPGraphQL Smart Cache 时，购物车、Customer 查询和携带 WooGraphQL 会话头的请求跳过公共结果缓存，避免加购后读取过期的空购物车。
- Astro 的公开商品、库存及类目查询通过 `x-wokiee-public-cache: 1` 跳过 Smart Cache 结果缓存，回源响应设置 `Cache-Control: no-store`，由 Astro 文件缓存分别管理有效期。本机已同步该 MU 插件；部署时也需要安装此版本，才能避免后端一小时旧结果叠加到库存缓存。
- 为 `ProductVariation` 提供 `storefrontGallery`，按 Primary 主图、Variation gallery 其余图片的顺序返回原图、缩略图和替代文本，重复图片去重。读取 WooCommerce 原生图库 API，后台重新排序或替换 Primary 后，商品内容缓存到期后的首次访问读取新配置。

迁移到其他 WordPress 时，将该 PHP 文件安装到目标站点的 `wp-content/mu-plugins/`。修改项目内的插件副本后，需要同步安装目录中的副本。

商品在 WooCommerce 后台维护。只显示对游客可见的商品，商品图片、描述、价格、分类、库存和规格从后端读取。空商品库会显示空状态。公开查询无需管理员密码或 WooCommerce REST API 密钥，也无需开启公开 GraphQL introspection。

## 公开内容文件缓存

`src/lib/content-cache.ts` 将公开查询结果保存为 JSON 文件，默认目录为进程工作目录下的 `.cache/public-content/`。BlogList、BlogArticle、CategoryInfo、Catalog、Recommendations、Product 和 MoreVariations 默认缓存 86400 秒（24 小时），覆盖博客列表、正文、推荐文章、商品目录、详情、价格、图片、属性、变体资料、尺码指南、商品信息折叠项，以及类目名称、说明、图片、数量和 FAQ。Recommendations 使用独立的 `PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS`，默认 86400 秒，整份缓存推荐商品、价格、规格及库存。

商品详情与目录中的商品和变体 `stockStatus`、`stockQuantity`、`manageStock` 通过独立的 ProductStock 查询按最多 50 个节点分批缓存，默认 300 秒（5 分钟）。读取商品时叠加库存结果，库存到期后只刷新相应库存批次，商品资料继续命中长缓存。详情中的变体分页也使用长缓存，库存覆盖已加载的全部变体。库存查询失败时走页面或接口错误处理，不保存错误结果；已删除或无法公开读取的库存节点返回空值时隐藏对应商品或变体。推荐区在一次 Recommendations 查询中读取商品与变体库存，并按推荐区有效期保存快照。

缓存键包含 WordPress GraphQL 地址、完整查询及变量、语言与币种上下文及缓存类型，分类、slug 和分页游标各自保存。仅显式启用且未传入 Cookie 对象的上述公开查询使用文件缓存，向 WordPress 传递的 Cookie 仅包含语言和币种。购物车、账户、结账、评论读取与所有写操作沿用各自的实时请求。

项目根目录 `.env` 可分别配置各内容类型的缓存目录和有效期，时间单位统一为秒。运行时环境变量优先于构建时的 `.env` 值。`.env.example` 提供完整配置项。

```dotenv
CONTENT_CACHE_DIR=.cache/public-content
CONTENT_CACHE_TTL_SECONDS=86400
BLOG_LIST_CACHE_TTL_SECONDS=
BLOG_ARTICLE_CACHE_TTL_SECONDS=
CATEGORY_CACHE_TTL_SECONDS=
CATALOG_CACHE_TTL_SECONDS=
PRODUCT_CACHE_TTL_SECONDS=
PRODUCT_VARIATIONS_CACHE_TTL_SECONDS=
PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS=86400
PRODUCT_STOCK_CACHE_TTL_SECONDS=300
```

| 环境变量 | 控制范围 | 未配置或留空时的有效期 |
| --- | --- | --- |
| `CONTENT_CACHE_TTL_SECONDS` | 全局默认值及全部文件缓存开关 | 86400 秒 |
| `BLOG_LIST_CACHE_TTL_SECONDS` | 博客列表、分类筛选及列表中的推荐文章 | 继承全局默认值 |
| `BLOG_ARTICLE_CACHE_TTL_SECONDS` | 文章正文、翻译关联及详情中的推荐文章 | 继承全局默认值 |
| `CATEGORY_CACHE_TTL_SECONDS` | 商品类目名称、描述、图片、数量及 FAQ | 继承全局默认值 |
| `CATALOG_CACHE_TTL_SECONDS` | 商品目录、筛选用商品资料及目录查询附带的类目数据 | 继承全局默认值 |
| `PRODUCT_CACHE_TTL_SECONDS` | 商品详情、首批变体、尺码指南及信息折叠项 | 继承全局默认值 |
| `PRODUCT_VARIATIONS_CACHE_TTL_SECONDS` | 超过首批 100 个变体的后续分页资料 | 继承全局默认值 |
| `PRODUCT_RECOMMENDATIONS_CACHE_TTL_SECONDS` | 商品页推荐区的商品、价格、规格及库存快照 | 86400 秒 |
| `PRODUCT_STOCK_CACHE_TTL_SECONDS` | 商品详情与目录中商品及全部已加载变体的库存 | 300 秒 |

例如，`BLOG_LIST_CACHE_TTL_SECONDS=600` 表示列表缓存 10 分钟，`BLOG_ARTICLE_CACHE_TTL_SECONDS=3600` 表示文章详情缓存 1 小时。各类型设为 `0` 时只关闭对应类型。全局 `CONTENT_CACHE_TTL_SECONDS=0` 优先关闭全部文件缓存，即使某个类型配置了正数也会关闭。空值、负数、非数字或超出数值范围的有效期回退到表中的默认值。推荐区默认有效期独立为 86400 秒，详情与目录的库存独立为 300 秒。

修改 `.env` 后重启开发服务。生产环境使用 `.env` 配置时需要重新构建并重启 Node 服务，也可通过 Node 进程环境变量覆盖并重启服务。已有缓存文件继续复用，缩短有效期后按写入时间重新校验，已经超过新有效期的缓存在下次访问时刷新。延长有效期时，已有文件仍在原到期时间刷新，新写入文件使用新有效期。

更新 WordPress 后，已有缓存将在到期后的首次请求刷新。当前采用 TTL 刷新，后台撤回文章、修改密码保护或更改 FAQ 也需要等待对应类型缓存过期。价格和促销信息默认最多等待 24 小时，商品详情与目录库存默认最多等待 5 分钟，推荐区的价格与库存快照默认最多等待 24 小时，最终可售数量和成交金额继续由 WooCommerce 在购物车及结账时校验。紧急更新可在停止服务后删除该专用缓存目录中的 JSON 文件，再启动服务。商品和类目回源依赖上述 MU 插件绕过 WordPress 结果缓存，博客仍受 WordPress 自身缓存策略影响。

缓存通过同目录临时文件和重命名提交，同一 Node 进程的同键并发请求合并回源，每个调用获得独立数据副本。多进程共享目录时可能同时回源，完整文件以最后一次成功写入为准。写入后每分钟至多清理一次，将结果文件保留到最近写入的 1000 份，并清理超过一小时的遗留临时文件。无效、损坏或过期文件触发回源；后端错误直接交给原有错误处理；磁盘写入失败时记录服务端日志并返回本次后端结果。

部署时为 Node 进程提供可写的专用目录，并保持在 Web 静态目录以外。需要跨重启或重新部署保留缓存时，将 `CONTENT_CACHE_DIR` 指向持久卷的绝对路径。每台服务器使用本地目录时，各自按 TTL 刷新。

构建后执行 `node --experimental-strip-types scripts/verify-content-cache.mjs`，验证磁盘命中、跨进程及 Astro 重启持久化、并发合并、数据副本、24 小时内容与 5 分钟库存、101 个变体及分页、八类内容独立有效期及关闭、全局继承和关闭、空值及无效值回退、旧缓存复用与有效期调整、库存独立过期、损坏、写入失败、语言与币种及分页隔离、库存错误恢复、删除商品隐藏，以及购物车和评论继续回源。独立关闭配置同时通过生产页面及接口检查。测试使用临时目录及模拟 WordPress，结束后清理。`scripts/verify-blog-retry.mjs` 显式关闭文件缓存以验证网络故障场景。

### 商品页首屏与缓存预热

商品页在读取主商品时同时发起页脚分类查询，主商品标题、价格、图库、规格、库存及 JSON-LD 继续由服务端输出。推荐区在浏览器加载页面后请求 `/api/product-recommendations?exclude={商品ID}&lang={语言}`，使用独立的 Recommendations 查询读取最多四件商品，后台排除当前商品，省略正文与分类字段。推荐区完整数据按 WordPress 地址、排除商品 ID、语言及币种分别保存到服务端文件缓存，默认有效期为 86400 秒，命中后直接使用商品及变体库存快照。推荐请求失败时提供重试，空结果也按相同有效期缓存并隐藏区域，错误结果不写入缓存，禁用 JavaScript 时提供 Shop all 链接。卡片继续复用规格选择、加购、收藏、对比和快速查看逻辑，商品链接保留当前语言，币种来自当前偏好 Cookie。

运行中的店面可使用以下只读脚本预热商品、对应库存、页脚分类和推荐数据。默认地址为 `http://localhost:4324`，默认商品为 `sample-color-size-sneakers`，语言为 `en`，币种为 `USD`。

```powershell
node scripts/warm-product-cache.mjs
# 部署后替换 URL 和热门商品，可重复传入 slug、language、currency
node scripts/warm-product-cache.mjs --url https://shop.example.com --slug popular-product --language en --currency USD
# 常驻轮询，每轮顺序读取，完成后等待 60 秒
node scripts/warm-product-cache.mjs --watch --interval 60
```

一次运行完成后退出，任一商品失败时退出码为 1。`--watch` 持续轮询，失败会在下一轮重试，部署时可由现有进程管理器运行。普通预热遵守原有 TTL，缓存到期后下一轮读取才会刷新，轮询间隔内到来的顾客请求仍可能承担一次回源。单进程同键并发继续合并，主商品库存保持独立的五分钟有效期，推荐区整份快照默认每天刷新。多实例需要分别预热各自的缓存，首次部署应先启动服务并完成一次预热再接入流量。开发模式首次访问还包含 Astro/Vite 编译开销，生产性能应使用构建后的 Node 服务评估。

构建后运行 `node scripts/verify-product-performance.mjs`，使用临时生产服务和模拟 WordPress 验证首屏查询边界、页脚并行、慢推荐、动态卡片交互、缺货禁用、法语和 EUR、推荐失败重试及空结果、无 JavaScript 入口、预热命中、主商品库存独立刷新，以及推荐区整份缓存 86400 秒、短库存缓存过期后推荐区继续命中、推荐到期后刷新库存快照。测试不写入真实后台。

## 数据与购物流程

Astro 使用 Node adapter 进行服务端渲染，公开博客、商品和类目信息优先读取服务端文件缓存，库存使用独立的短期文件缓存。浏览器通过同源 `/api/cart` 调用购物车接口，WooGraphQL 会话保存在 HttpOnly Cookie 中。

- 简单商品可以从列表或详情页加入购物车。
- 可变商品默认选择按后台顺序排列的第一个可购买完整规格组合，选中后更新价格；售罄规格显示禁用状态，支持键盘选择。规格价格及库存来自 WooCommerce。
- 配置专属图片的变体使用横向平铺、可换行的 Primary 缩略图作为选择项。缩略图框为 80×80 的正方形，图片按框内高度等比缩放并居中裁切，填满框内区域。选中项显示黑色细边框，颜色名称显示在上方标题中。图片下方隐藏名称，同时保留单选项的无障碍名称和悬停提示。进入页面时默认选中第一个可购买规格，同步显示对应图库的 Primary，左侧缩略图可继续切换细节图。没有专属图片的变体使用父商品图库。变体图库仅在详情查询中加载。
- 多属性商品按 Color、Size 等属性分组选择，显示各组当前值。按图库在属性值之间的对应关系识别图片属性，文字属性使用平铺按钮和黑色选中态。选择图片属性时切换整套图库，切换文字尺码时保留当前细节图。只有完整且可购买的组合才能加购，更换颜色时会清除在新颜色中缺货的尺码。价格与加购 ID 按真实 WooCommerce 组合变体匹配。
- 商品详情采用左侧大图与桌面竖排缩略图、右侧购买信息的布局，手机端缩略图横排。支持图片选中状态、数量加减、折叠描述与属性详情，下方展示后台其他商品。手机端滚动到购买按钮上方后显示底部固定加购按钮，关联同一商品表单并保留所选变体和数量；滚回主按钮处自动收起。库存和购物车请求状态同步更新，iPhone 安全区域留白。订阅表单通过 Newsletter 入口主动打开，初次访问保持收起，手机商品页继续隐藏该入口和弹窗。
- 商品或当前选中的变体在 WooCommerce 开启 `Track stock quantity for this product` 且库存数量在 0 到 50 之间时，购买信息区显示橙色火焰图标和 `Just x left. Order soon!`。可变商品切换规格时同步更新提示，未满足条件时自动隐藏。
- 商品图库包含多张图片时，桌面端鼠标悬停主图可显示上一张和下一张按钮，键盘聚焦时也会显示；手机端可在主图左右滑动。切换会同步缩略图选中状态，并按当前商品或变体图库循环浏览。
- 购物车支持增减数量、移除商品、应用和移除优惠码。购物车页面提供免运费进度、订单备注、条款确认和结账摘要，Mini Cart 保留紧凑布局。
- 最后一件商品移除或数量减至零后，购物车接口自动清除 WooCommerce 会话中的全部优惠码，再返回更新后的金额。重新加载空购物车时也会清理历史残留优惠码。构建后运行 `node scripts/verify-cart-coupons.mjs` 验证服务端清理、失败重试、重新加购及桌面和手机端的 Cart、Mini Cart 同步。
- Cart 和 Mini Cart 增减数量或移除商品时，在对应商品上覆盖半透明遮罩与蓝色旋转 loading，等待 WooCommerce 确认后更新数量、金额或移除商品。数量减至零时沿用此状态，失败后保留原数量并恢复操作。
- 购物车抽屉、数量角标、购物车页面共用后端会话。页头与手机底栏的购物车数量角标在数量为 0 或尚未加载时隐藏，数量大于 0 时显示，清空购物车后同步隐藏。
- 加购、数量和优惠码变更的 GraphQL mutation 直接返回完整购物车及免运费进度，避免操作完成后再串行查询一次购物车。MU 插件在 `RootMutation` 暴露相同的免运费进度字段，部署时需安装项目内更新后的 `wordpress/wokiee-storefront.php`。
- `/api/cart` 对同时没有账户凭据和购物车会话的 GET 请求，按后台地址、语言和币种在当前 Node 进程中复用 30 秒空购物车结果，最多保留 64 组。仅复用无商品、无优惠码及无免运费进度的成功响应，首次空车读取不向浏览器签发购物车会话，首次加购正常建立会话。携带账户或购物车凭据的读取及所有写入继续实时回源，响应继续使用 `private, no-store`。冷启动和缓存过期后的首次读取仍等待 WordPress。
- Mini Cart 商品项左侧显示商品图片，右侧显示品牌、单价、规格、数量控件、删除按钮和蓝色商品小计。品牌和单价根据 WooCommerce 返回的数据展示。
- Mini Cart 加载骨架与商品列表共用 20px 两侧内边距、缩略图列宽和 120:154 图片比例，窄屏保持内容在抽屉内展示。
- Cart 和 Mini Cart 商品上方显示当前配送区域的免运费进度。数据来自 WooCommerce 已启用的 Free shipping 配送方式，支持最低订单金额以及最低金额或免运费优惠券的条件，并按后台设置计算折扣。数量和优惠码变化时刷新。没有适用金额门槛、购物车无需配送或存在多个配送包时隐藏。配送地址改变后匹配的区域可能变化。
- Mini Cart 的金额、优惠码及 View cart（黑底白字）、Proceed to checkout 按钮位于抽屉底部，商品列表独立滚动。金额及优惠码区域在空间不足时可滚动。
- 金额、折扣和库存校验由 WooCommerce 计算。
- `/checkout` 页面由 Astro 渲染，通过同源 `/api/checkout` 代理访问 WooCommerce Store API。WooCommerce 返回当前可用配送和支付方式并计算税费、优惠及最终金额，订单在后台创建。支付网关继续由 WooCommerce 处理，网关要求的卡片组件或支付数据由对应网关集成提供，店面不会采集或保存卡号。
- 外部商品详情提供外部购买链接。组合商品目前提示用户选择独立商品。

首页按现有服饰、鞋履和配饰目录描述主营品类。正式品牌主体、客服资料、商品内容和政策仍需商家核实。账户、订单管理和结账使用 Astro 店面页面，付款服务由 WooCommerce 及已配置的支付提供商承载。

## PayPal、信用卡与钱包支付

Astro 结账接入 **Payment Plugins for PayPal WooCommerce**。本机检查时插件使用 Sandbox，PayPal 和信用卡网关已启用。支付选择显示后台标题，并为 PayPal、Google Pay、Apple Pay 显示插件配套图标，为信用卡及 WooCommerce 通用网关显示对应类别图标。确认订单后展示 PayPal 按钮或 PayPal CardFields 信用卡托管输入框。Google Pay、Apple Pay 在后台启用并通过 SDK 商户、浏览器和设备资格检查后显示。顾客完成授权后，WooCommerce 插件处理 capture / authorize、3DS、订单状态和 webhook。信用卡号、有效期和安全码直接提交给 PayPal。

- `wordpress/wokiee-paypal.php` 安装到 WordPress 的 `wp-content/mu-plugins/`，本机已同步。部署时与现有 `wokiee-storefront.php`、`wokiee-account.php` 一起安装，修改仓库副本后同步。保留第三方 PayPal 插件原始文件。
- 集成通过 Store API 购物车扩展读取公开 Client ID、环境、币种和可用网关。Astro 同源 `/api/checkout` 使用 HttpOnly 购物车令牌转交 PayPal 建单请求，复用插件原生 `cart/order`，并将生成的 PayPal 订单绑定到当前购物车、网关和金额。最终提交携带授权订单 ID，服务端复核绑定与金额。
- PayPal 应用密钥继续由后台插件保管。部署时在 WooCommerce 支付设置中连接实际商户，选择正确环境并启用所需网关。Google Pay 和 Apple Pay 还需完成 PayPal 对应能力的开通。Apple Pay 需为实际前端支付域名完成验证，正式支付域名使用 HTTPS。
- `public/.well-known/apple-developer-merchantid-domain-association` 复用已安装 PayPal 插件附带的验证文件，前端验证路径已检查返回 200。部署后需在 PayPal 完成实际店面域名注册；插件更新验证文件时同步此副本。
- 支付 iframe 的高度由 PayPal SDK 自适应管理。CardFields 通过 SDK 样式清除 iframe 内部 body 的默认 6px padding，输入框本身绘制边框，避免外框和内部内容的高度不一致。
- 本机 Chrome 手机模拟曾在 393px 宽、DPR 3 时出现支付 iframe 视口失配，信用卡外框为 361×48px，内部视口仅为 120×16px。同一标签页切换为 393px 宽、DPR 1 的响应式预览后，现有字段立即完整显示，PayPal 按钮内部视口与外框同为 346×48px。遇到同比例裁切时可先以 DPR 1 做对照，再以真实手机验证。该对照仅验证本机预览显示，真实手机及高 DPR 设备仍需独立验收。
- 2026 年 12 月 30 日核查本机 Chrome 版本为 `159.0.8154.113`。Chromium 官方缺陷 [590532657](https://issues.chromium.org/issues/590532657) 记录了设备模拟 DPR 与宿主显示器 DPR 不同时，跨站 iframe 按错误比例布局和绘制的问题；[595375533](https://issues.chromium.org/issues/595375533) 记录了 Windows 下 DPR 2、3 的对应现象，并被合并至主单。修复变更 [8975977](https://chromium-review.googlesource.com/8975977) 已于 2026 年 12 月 29 日 19:35 UTC 合并到主分支，提交位置为 `1783861`，修改 Blink 对跨进程 iframe 的原始 DPR 传递。全设备验收需保留各预设的原始尺寸、DPR、手机模式和方向，使用真实 PayPal SDK 验证 iframe 内容及交互。下面的模拟 SDK 脚本仅覆盖所列流程回归范围。
- `node scripts/verify-paypal.mjs` 使用模拟 SDK 和接口验证 1440、1024、768、390、320 像素下的 PayPal、信用卡、Google Pay、Apple Pay 授权流程、托管输入框、信用卡失败重试、Google Pay 3DS 回调及不可用钱包隐藏。检查 SDK wrapper 高度保持、iframe 内部输入框完整可见，并覆盖 URL、刷新、历史导航和付款区域与摘要的布局关系。脚本不实际扣款。`node scripts/verify-checkout.mjs` 覆盖结账流程、delivery 直接访问、步骤 URL、历史导航和地址回填。
- `node scripts/verify-paypal-devices.mjs` 使用本机已安装的 Chrome 有界面模式加载真实 PayPal SDK，覆盖截图列出的 13 个 DevTools 预设。尺寸、DPR、User-Agent、mobile 和 touch 参数依据脚本中固定版本的 DevTools 源码，包含普通设备横竖屏、两款折叠屏外屏及展开尺寸、Nest Hub Max 横屏，共 58 个支付显示检查项。每项检查页面溢出、支付 iframe 内外视口尺寸及控件边界，信用卡显示通过后继续检查字段聚焦。购物车、地址和订单提交接口由测试会话拦截，付款提交被阻止，后台仅提供只读公开支付配置。截图和逐项测量结果写入 `.astro/paypal-devices/`，任何失败使脚本以非零状态退出。可通过环境变量 `PAYPAL_DEVICE_FILTER` 按设备名称筛选，`PAYPAL_HEADLESS=1` 仅用于额外的无界面对照。模拟检查覆盖所列参数，铰链、屏幕姿态、刘海安全区及真机 Safari/Chrome 仍需独立验收。
- 此前在 Chrome `159.0.8154.113` 执行真实 SDK 矩阵，13 个设备、58 项均复现支付 iframe 内外宽度失配，显示验收未通过。58 项页面均无横向溢出。各 DPR 下外框高度均为 48px，内部视口高度分别为 DPR 2 时 36px、DPR 2.25 时 32px、DPR 2.625 时 27px、DPR 3 时 24px。该版本的 DevTools 设备模拟仍有上述浏览器缺陷。

### 本机修复版预览

项目临时目录 `.astro/browser-fix/chrome-win/` 已放置官方 Chromium Windows x64 快照 `1784171`，版本为 `162.0.8248.0`，包含上述引擎修复。下载文件依据 Google Storage 元数据核对 MD5，值为 `y3k+4wvqfcwzJnrHwENHhw==`。该快照是开发预览构建。

运行本机前端服务后，双击根目录的 `checkout-preview.cmd`，使用此 Chromium 打开 `http://127.0.0.1:4322/checkout?step=delivery`。预览配置保存在 `.astro/browser-fix/profile/`，首次使用需在该窗口重新加购并填写测试地址。可在该窗口打开 DevTools 选择原设备预设。浏览器文件和独立配置目录由 `.gitignore` 排除。

真实 SDK 复测可指定浏览器路径与报告目录。

```powershell
$env:PAYPAL_BROWSER_EXECUTABLE=(Resolve-Path .astro/browser-fix/chrome-win/chrome.exe).Path
$env:PAYPAL_OUTPUT_DIRECTORY=".astro/paypal-fixed-final"
node scripts/verify-paypal-devices.mjs
```

脚本检查原始 DPR、iframe 内外尺寸、控件边界、信用卡字段触屏聚焦及控件底边的截图像素，保存逐项原始数据和控件截图。支付组件首次就绪后默认固定页面位置持续观察 60 秒，每秒采样尺寸，每 10 秒保存视口截图，期间出现一次尺寸失配即判为失败，观察继续至结束。报告保留完整时间线及 iframe 导航事件，避免首帧正常掩盖后续退化。`PAYPAL_OBSERVATION_SECONDS` 可调整观察时长，`PAYPAL_MODE_FILTER=portrait` 可限定竖屏，`PAYPAL_WORKERS` 可设置 1 至 8 个独立测试上下文并发，默认单个。`PAYPAL_DESKTOP_ONLY=1` 切换为 1440px 宽、DPR 1 和 1.5 的桌面补充检查。浏览器目录缺失时，官方快照地址为 [Chromium Windows x64 1784171](https://storage.googleapis.com/chromium-browser-snapshots/Win_x64/1784171/chrome-win.zip)，解压到 `.astro/browser-fix/` 后应存在 `chrome-win/chrome.exe`。

2026 年 12 月 30 日此前的短时复测中，13 个设备、58 项、145 张控件底边截图、4 项桌面补充及 6 次在线 DPR 切换检查通过。这些检查在首次尺寸正常后即进入截图与交互，未覆盖延时退化。原始报告位于 `.astro/paypal-fixed-final/results.json`、`.astro/paypal-fixed-desktop/results.json` 和 `.astro/paypal-fixed-switch/results.json`，仅代表上述短时验收范围。用户反馈等待后仍出现截断，因此已补充上述完整观察窗口。真机浏览器、折叠姿态与铰链、安全区及实际交易仍需独立验收。

2026 年 12 月 30 日针对用户再次提供的截图，按 iPhone 16 Pro Max 竖屏 440×956、DPR 3 重新加载真实 PayPal SDK，两种支付方式各持续观察 60 秒。Chrome `159.0.8154.113` 的两项检查均失败，信用卡 iframe 外框为 408×48px，内部视口为 136×16px，PayPal 内部视口为 204×24px。独立 Chromium `162.0.8248.0` 的两项检查均通过，内部视口与外框同为 408×48px，并通过控件底边像素及信用卡字段触屏聚焦检查。报告分别位于 `.astro/paypal-current-recheck/results.json` 和 `.astro/paypal-preview-recheck/results.json`。当前普通 Chrome 的设备模拟裁切仍可复现，独立预览的通过结果仅适用于上述浏览器和测试参数。此次测试拦截购物车、地址与订单提交接口，未执行交易，真机显示仍待验收。

针对上述裁切，页面端曾实验容器高度、CSS zoom、transform、iframe 尺寸补偿、裁切边界及固定定位。尺寸补偿可使内部视口达到目标尺寸，但截图复核仍发现控件右侧裁切，部分方案引入页面横向溢出。相关实验代码已撤回。真实 SDK 验收将控件底边像素覆盖率要求从 70% 提高到 90%，减少部分裁切被误判为通过的情况。

撤回实验后，Chromium `162.0.8248.0` 在 440×956、DPR 3 下的 PayPal 和信用卡各通过 60 秒观察、90% 底边像素覆盖率检查及信用卡触屏聚焦检查，报告位于 `.astro/paypal-final-strict-modern/results.json`。项目 `npm run build` 通过。Chrome `159.0.8154.113` 的设备模拟裁切仍待解决。

本机已验证真实 Sandbox 建单，以及真实 PayPal SDK 的支付方式资格检查和 CardFields iframe 渲染。真实扣款、3DS 挑战完成、webhook 回写，以及 Google Pay、Apple Pay 真机交易仍需使用对应 Sandbox 买家、测试卡和已开通的钱包配置验收。

## 邮件订阅弹窗

全站右下角显示 `NewsletterPopup.astro`，桌面采用图片与表单并排布局，手机端隐藏图片。图片复用 `/images/about-everyday.jpg`，社媒复用现有链接。未订阅时关闭弹窗后，间隔 12 小时再次提示，关闭时间通过浏览器本地存储在标签页和会话间共享。成功订阅状态也保存在当前浏览器本地，成功提示为 `Thanks for subscribing`，显示 3 秒后向右滑出，动画结束隐藏；失败保留邮箱并允许重试。遵循系统减少动态效果设置。

通过同源 `/api/newsletter` 提交到 Gravity Forms GraphQL。后台 Forms → Storefront Newsletter → Entries 查看订阅邮箱，Email 字段禁止重复。该功能保存订阅记录，群发邮件服务需另行接入。`wordpress/newsletter-form.json` 可直接导入 Gravity Forms。迁移安装时配置 `WORDPRESS_PATH` 后运行 `php scripts/setup-newsletter.php`，会幂等创建表单、保存表单 ID 并同步 `wokiee-information.php` 插件。此脚本会覆盖目标同名插件，部署前核对独立修改。

## 加载状态

已有的加载提示使用骨架屏，覆盖账户内容、购物车页面与抽屉、商品评价摘要，以及提问发送按钮。账户页首次读取会话时按订单、地址、总览和表单结构展示占位，数据返回后由真实内容替换，失败时保留错误提示及原有重试入口。登录和注册 Tab 在当前页面即时切换，不重新读取会话或显示切换骨架。骨架使用共享 CSS 脉冲动画，遵循系统减少动态效果设置，并通过无障碍状态提供英文加载说明。

原本只有按钮禁用状态的操作保持原有交互。购物车验收脚本通过 `[data-cart-loading]` 的 `hidden` 状态判断初次加载成功。

## 客户账户

网站界面默认英文，账户数据持久化到 WordPress 和 WooCommerce。

- `/account` 为账户总览。
- `/account/orders` 为当前用户订单列表，每页 10 条；`/account/orders/{ID}` 显示订单商品、下单时的地址、金额明细及物流。订单接口始终校验当前用户归属，兼容 WooCommerce CRUD 与 HPOS。
- `/account/addresses` 支持最多 30 个地址，提供新增、编辑、删除，以及分别设置默认 shipping / billing 地址。首次读取兼容 WooCommerce 已有默认地址，默认地址同步原生 customer 字段供结账使用。删除默认地址后优先使用剩余第一个地址，清空地址簿时同步清空默认地址。版本号及数据库锁避免不同标签页覆盖修改。
- 新增和编辑地址中的国家与省份使用可搜索下拉框，支持名称、国家代码或省份代码搜索，以及方向键、Enter、Escape 和 Tab 操作。国家选项和已选国家显示本地打包的 SVG 国旗，素材依赖固定版本的 `flag-icons`，选择器在打开地址弹窗时按需加载。切换国家会清空旧省份并重新读取对应选项；WooCommerce 未提供省份列表的国家保留自由输入。
- 国家下拉依次优先显示美国、加拿大、法国、德国、西班牙、意大利，其余国家按英文名称排序。固定顺序位于 `src/scripts/address-select.ts` 的 `priorityCountries`，仅显示后台提供的国家选项。
- `/account/profile` 支持姓名、显示名、邮箱和密码修改。更改邮箱或密码需要当前密码，修改密码会撤销旧会话并建立新会话。
- `/account/login`、`/account/register`、`/account/forgot-password`、`/account/reset-password` 和 `/account/verify-email` 提供登录、注册、邮件找回密码及邮箱验证。未登录时，Sign in 和 Create account 在同一组 Tab 中切换，页面内即时更新并支持浏览器前进和后退。注册需要两次输入一致的密码，创建账户后通过 WordPress `wp_mail` 自动发送验证链接。邮箱未验证不影响登录和账户使用，验证链接默认有效 24 小时。新密码至少 12 个字符。Remember me 为 14 天，普通登录为 2 天。注册开关使用 WooCommerce → Settings → Accounts & Privacy → Allow customers to create an account on the My account page。
- `/order-tracking` 无需登录即可访问，游客填写原生 WooCommerce 订单号与下单时的 billing email 查询订单状态、承运商和运单号。登录后仅填写订单号，服务端通过当前账户校验订单归属，订单 billing email 与账户邮箱不同时也可查询。查询结果仅显示必要订单与物流信息。账户会话检查失败时仍提供游客表单；提交时登录过期会保留订单号并显示 billing email 输入框。
- Header 的 Account 图标支持桌面 hover、点击、键盘与 Escape 关闭；手机端从底栏 Account 点击展开账户菜单。移动端弹层在底栏上方水平居中，左右各留 16px，最大宽度 448px，右上角提供 X 关闭按钮，关闭后焦点返回 Account 图标；较矮屏幕内可滚动。登录后显示当前账户入口与 Sign out。
- 账户操作页和订单追踪页不显示订阅弹窗，避免遮挡账户表单及提交状态。
- 移动菜单包含独立 Account 分区，以图标和文字展示 Compare、Wishlist、Orders、Profile、Addresses 与 Order tracking。收藏和对比数量读取现有本地数据，并随增删及跨标签页修改同步；点击打开共用的收藏或对比弹窗。游客显示 Create account 和蓝色 Sign in to Wokiee 按钮，后台关闭注册时隐藏注册入口；登录后显示 My account 与 Sign out。登录入口使用本站 WordPress 账户。

后端插件为 `wordpress/wokiee-account.php`，安装到 WordPress 的 `wp-content/mu-plugins/`。本机已安装。迁移时可在配置 `WORDPRESS_PATH` 后执行 `php scripts/setup-accounts.php`，该脚本安装插件并开启 WooCommerce 账户注册。它会覆盖目标目录中同名插件，部署前需核对目标副本有无独立修改。

认证使用 WordPress 原生密码验证、登录 Cookie 签发与 `WP_Session_Tokens` 撤销功能，通过 Astro 同源 `/api/account/*` 代理访问。凭据仅保存在 HttpOnly、SameSite Cookie，所有账户响应禁止公共缓存，写入检查 Origin，认证及公开追踪入口限流。国家与省份列表为公开只读数据，供游客填写 Astro checkout 地址；地址簿、订单及个人资料仍要求登录。WooGraphQL 请求携带相同身份，沿用其原生登录购物车迁移；Astro checkout 使用对应 WooCommerce 会话签发 Store API 令牌并完成订单提交。退出时撤销当前会话并清除店面认证和购物车 Cookie。

`/api/account/session` 在没有 `wokiee_auth` 凭据时，在当前 Node 进程中复用 30 秒游客状态及后台注册开关，后台关闭或开启注册最多等待此有效期反映到游客界面，实际注册提交仍由后台实时校验。携带账户凭据时每次验证 WordPress 会话，过期凭据继续清理。错误响应不保存，浏览器响应继续使用 `private, no-store`。此优化与空购物车复用通过构建后的 `node scripts/verify-session-cart-performance.mjs` 验证。

找回密码邮件由 WordPress `wp_mail` 发送。部署到正式域名时，需设置 WordPress option `wokiee_storefront_url` 或在 `wp-config.php` 中定义 `WOKIEE_STOREFRONT_URL` 为正式店面地址，邮件链接使用该地址。本机默认 `http://127.0.0.1:4322`。正式邮件投递使用商店配置的邮件服务。

WooCommerce 后台订单编辑页的 **Storefront tracking** 可填写 Carrier、Tracking number、Tracking URL。也可读取 WooCommerce Shipment Tracking 常用的 `_wc_shipment_tracking_items` 元数据。已有插件只有运单号而没有 custom tracking link 时，店面显示运单号。后台未录入物流时显示真实订单状态及物流未添加提示。

账户验收脚本为 `scripts/verify-accounts.mjs`，需要 `PHP_BINARY`、`PHP_CONFIG` 和 `WORDPRESS_PATH`，可用 `STOREFRONT_URL` 覆盖前端地址。脚本使用独立标记的临时客户和订单，结束后清理自身数据，检查账户、地址、订单隔离、追踪、登录购物车迁移与结账身份，并保存桌面/手机截图到系统临时目录。

`node scripts/verify-address-selects.mjs` 使用模拟账户接口验证 1440、390、320 像素下的地址新增与编辑、国家优先顺序与字母排序、国旗加载、名称和代码搜索、重音及中文搜索、键盘和触屏操作、国家省份联动、自由输入省份、必填校验及保存代码，截图写入 `.astro/address-dropdown-{宽度}.png`。此脚本不写入后台数据。

`node scripts/verify-tracking.mjs` 使用模拟接口验证桌面和手机端的游客订单号加邮箱查询、登录后免邮箱、错误输入、会话检查失败及提交时过期的处理，截图写入 `.astro/tracking-*.png`。真实后端的游客查询、登录订单归属和不同 billing email 场景包含在 `scripts/verify-accounts.mjs` 中。

## 商品列表卡片

Shop、类目页、首页和详情页推荐区共用 `ProductCard.astro`。卡片采用圆角大图、商品名称、蓝色价格和平铺规格。桌面悬停或键盘聚焦时，图片下沿收起，展示右侧收藏、对比、快速查看图标及底部加购按钮，网格位置保持稳定。触屏设备直接显示这些操作。有多张商品图片时，可用图片左下角箭头切换。

规格选项、价格和库存来自 WooCommerce，默认选中首个可购买完整组合，缺货组合置灰划线。选中后可直接在列表加购，购物车继续使用原有 WooCommerce 会话。尚未完整载入所有变体的商品、外部商品和组合商品通过 View product 进入详情处理。品牌小字读取商品的 Brand 或 Manufacturer 属性，未配置时隐藏。

快速查看在当前页面弹窗复用已加载的图片与规格，支持选择规格和加购，也可进入完整详情。收藏和最多四件商品的对比保存在当前浏览器的 localStorage 中，对比加入第五件时移除最早一件。对比展示选定商品的价格、库存和属性。清除浏览器网站数据会清空这些选择，浏览器禁用存储时仅在当前页面保留。

点击页头心形按钮打开与 Mini Cart 同宽的右侧 Wishlist 抽屉，手机端铺满屏幕。列表提供商品缩略图、名称、价格、库存及加购、商品详情、移除收藏图标按钮，支持 Esc、遮罩关闭、键盘焦点循环及关闭后返回触发位置。打开时通过同源 `/api/wishlist?slug=商品slug` 刷新后台商品数据，兼容旧收藏记录；刷新失败可重试，缺货或已下架商品禁用购买。简单商品直接加购，可变商品默认选中第一个可购买组合，可在抽屉内调整规格后加购。其他商品类型通过详情图标进入商品页。加购成功后切换到 Mini Cart，收藏继续保留，失败时留在 Wishlist 便于重试。

## 商店信息页与联系表单

网站默认以英文展示以下页面，页头、页脚及移动菜单已接入相关入口，页面内可切换其他信息页。

| 页面 | 店面地址 |
| --- | --- |
| About us | `/about-us` |
| Contact us | `/contact-us` |
| Shipping & Returns | `/shipping-returns` |
| Request a return | `/request-return` |
| Payment | `/payment` |
| Warranty | `/warranty` |
| Privacy Policy | `/privacy-policy` |
| Terms & Conditions | `/terms-and-conditions` |
| Cookies Policy | `/cookies-policy` |

九页为独立的 Astro 前端代码页面，使用服务端按需渲染，以读取当前请求的语言和 Cookie。页面内容维护在 `src/pages/privacy-policy.astro`、`terms-and-conditions.astro`、`cookies-policy.astro`、`about-us.astro`、`contact-us.astro`、`shipping-returns.astro`、`request-return.astro`、`payment.astro`、`warranty.astro`，修改后重新构建和部署。信息页内容区域沿用全站 `--site-max-width` 与 `--site-gutter`，侧栏左边界及正文右边界分别与页头、面包屑的内容边界对齐，正文填满剩余列宽。

信息页在页头下方、面包屑上方共用照片背景 Hero，展示当前页面的唯一主标题和传给 `InformationLayout.astro` 的 `description` 简介。Hero 文字继续沿用全站容器边界，手机端自适应换行及图片裁切。背景文件为 `public/images/information-hero.webp`，使用 Unsplash 服饰陈列照片作为示意素材，可替换为商店自有横幅图片。共享样式维护在 `src/styles/information.css`。[原始图片来源](https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=2400&q=85)

### 退货申请

Shipping & Returns 的 Request a return 与 Send a return enquiry 进入独立的 `/request-return` 页面，信息页侧栏也提供入口。表单包含姓名、订单邮箱、订单号、退货商品及数量，以及退货原因下拉框。预置 Size does not fit、Item arrived damaged or faulty、Received the wrong item、Item not as described、Changed my mind 和 Other Reason。仅选择 Other Reason 时显示必填的 Other reason details 文本框；切换为预置原因时隐藏并停用文本框，接口忽略其旧内容，成功提交后重置。界面沿用店面英文与信息页布局。此页隐藏订阅弹窗，避免遮挡表单。

退货申请复用 `ContactForm.astro` 的字段渲染与提交反馈，通过独立的 `/api/returns` 接口调用 Gravity Forms GraphQL，记录保存到后台 **Forms → Entries → Storefront Returns**。字段定义与可导入配置为 `wordpress/return-form.json`。提交时校验来源、蜜罐、必填、邮箱和长度，并核对后台字段配置；失败保留输入，成功清空表单。同一邮箱的联系与退货提交共用一分钟频率限制。

已有退货表单运行 `scripts/setup-information.php --update-return-fields` 将字段 5 升级为下拉框、字段 6 升级为 Other Reason 条件必填文本框。已有 Entry 保留原字段值，后台同步使用 Gravity Forms 条件逻辑。新增表单直接采用此配置。

运行 `scripts/setup-information.php` 会同步 `wordpress/wokiee-information.php` 并幂等建立联系与退货表单，本机退货表单 ID 为 3。迁移时使用下方 Local PHP 配置或部署环境 PHP，并设置 `WORDPRESS_PATH`；也可导入 `return-form.json` 后在 WordPress 设置 → 常规 → Storefront return form 选择对应表单。修改仓库插件后同步安装目录。退货申请由商店人工审核，后续联系通过商店客服处理；新建退货表单没有配置邮件通知，需要通知时在 Gravity Forms 后台配置。

`node scripts/verify-returns.mjs` 使用 `PHP_BINARY`、`PHP_CONFIG`、`WORDPRESS_PATH` 和可选 `STOREFRONT_URL` 验证退货入口、五种屏宽、字段与来源校验、失败重试、真实 GraphQL 提交、独立后台六字段入库及重复提交限流，并清理本次随机测试记录。截图保存到 `.astro/returns-{宽度}.png`。`node scripts/verify-information-static.mjs` 覆盖全部九个静态信息页及退货字段。

### 顶部地区与语言菜单

`src/components/LocaleMenu.astro` 提供参考图中的国家币种及语言下拉菜单，桌面位于顶部右侧，手机位于侧边菜单。移动菜单中的社媒图标为 24px，链接点击区域至少为 32×32px。国家包括 France、Germany、Italy、Spain、United States，语言包括 English、Italiano、Français、Deutsch、العربية。初始选择 United States 和 English。国旗复用本地 `flag-icons`，菜单支持点击、键盘、Esc 和点击外部关闭，选择通过 localStorage 保留并同步其他标签页。

当前菜单保存地区与语言偏好，菜单说明中明确标示实际支持范围。网站正文仍为英文，价格与支付仍使用 WooCommerce 商店真实币种。实际翻译内容、汇率转换和多币种结算尚未实现，需要另行接入后台对应能力。切换偏好不会改写真实商品或订单金额。

顶部已移除 Location，Payment 和 Warranty 链接连接上述静态页，手机与页脚同步。社媒图标在 `src/components/SocialLinks.astro` 统一维护 TikTok、Instagram、YouTube 的名称和地址。尚未提供品牌账号，因此当前链接使用各平台首页，上线时替换为正式账号主页。

`node scripts/verify-locale.mjs` 验证五种屏宽的选择、持久化、国旗、Esc、社媒入口及溢出，测试模拟购物车和账户接口。`node scripts/verify-information-static.mjs` 覆盖全部九个静态信息页。

页面共用 `src/layouts/InformationLayout.astro` 和 `src/styles/information.css`。九页统一使用 Lucide 导航图标、蓝色选中状态、标题图标和分节排版。桌面为固定宽度侧栏与正文双列，800px 及以下通过原生下拉菜单切换页面；禁用 JavaScript 时显示普通导航链接。服务入口采用带图标与箭头的链接，联系与退货表单统一浅灰输入框、蓝色提交按钮、键盘焦点及状态反馈，600px 及以下表单改为单列。Contact us 与 Shipping & Returns 有订单追踪及售后入口。About us 使用本地图片 `public/images/about-everyday.jpg`，来源为本机已有示例商品媒体。此前后台建立的页面和结账政策关联属于兼容数据，店面正文以后以前端源文件为准。结账政策链接沿用账户功能的 `WOKIEE_STOREFRONT_URL` 或 `wokiee_storefront_url` 配置。

当前政策和介绍为英文初稿，覆盖现有账户、订单、评价、留言和浏览器存储功能。正式上线前需由商家补充真实经营主体和联系方式，确定配送范围、时效、退货期限、费用及适用条件，并按实际运营及适用法律审阅。初稿没有预设退货天数或配送承诺。

### Gravity Forms 配置

本机已安装 [wokiee-information.php](wordpress/wokiee-information.php) 到 `wp-content/mu-plugins/`，创建 **Storefront Contact** 表单。Contact us 表单使用 `wordpress/contact-form.json` 的本地字段配置静态渲染。顾客提交时，浏览器经同源 `/api/contact` 获取后台当前表单 ID 和约束并调用插件原生 `submitGfForm` mutation。姓名、邮箱、订单号（可选）、主题和留言均存入 **Forms → Entries → Storefront Contact**，后台可查看、搜索、标记已读、添加备注及删除。

表单字段 ID、类型、标签、顺序、必填和长度以本地 `wordpress/contact-form.json` 为前端配置来源。修改字段时同步后台表单配置并重新构建，提交接口会核对字段 ID、类型和可见性，支持 Text、Email 和 Paragraph Text，单页且不使用条件逻辑。需要新增其他字段类型、邮件确认、多页或验证码时，应同时扩展前端渲染与 GraphQL 输入映射。后端确认消息可在 **Settings → Confirmations** 编辑，店面按纯文本显示。该页提交成功后留在当前页。跳转类型确认采用店面默认成功提示。

表单含前端蜜罐和来源校验，前后端均验证输入；Gravity Forms 原生校验及反垃圾扩展继续生效。后台对同一邮箱成功提交设置一分钟间隔，公开 GraphQL 直接提交也会经过此检查。发送期间禁用按钮，失败保留输入并支持重试，成功清空表单。联系方式不会随公共响应返回。

**邮件通知初始关闭**，留言会正常保存 Entries。需要通知时，在 **Forms → Storefront Contact → Settings → Notifications** 启用 **Contact message notification**，将收件人及发件人改为正式地址，并检查 FluentSMTP 投递。预置 Reply-To 使用顾客邮箱，邮件正文包含全部字段，可从邮件客户端回复。此功能不包含双向邮件工单同步。

### 导入和迁移

在新站点启用 Gravity Forms、WPGraphQL、WPGraphQL for Gravity Forms。可在 **Forms → Import/Export → Import Forms** 导入 [contact-form.json](wordpress/contact-form.json)，再到 **设置 → 常规 → Storefront contact form** 选择导入的表单。该 JSON 只有表单配置，不含留言数据。

完整安装使用本 README 的 Local PHP 环境执行 `scripts/setup-information.php`，先配置 `WORDPRESS_PATH`。脚本同步联系表单插件，并在尚未选择有效表单时创建联系表单。重复执行保留已有表单修改。导入现有表单后先选择表单，再运行安装，可避免重复创建。六页 HTML 随前端构建产物一起部署。

`node scripts/verify-information.mjs` 使用 `PHP_BINARY`、`PHP_CONFIG`、`WORDPRESS_PATH` 和可选 `STOREFRONT_URL` 执行验收。检查九页、五种屏宽、404、桌面侧栏与手机下拉切换、无 JavaScript 导航、表单触控尺寸、输入校验、来源和蜜罐校验、失败恢复、真实 GraphQL 提交、后台 Entries 及重复提交限制，结束后清理带随机测试邮箱的记录。真实提交前会检查联系表单通知已关闭。截图保存到 `.astro/information-*.png` 及 `.astro/{页面}-{宽度}.png`。

此脚本为页面布局验收模拟共用页头的空购物车和游客账户状态，联系表单的查询、提交及后台记录检查使用真实服务。

构建后执行 `node scripts/verify-information-static.mjs` 验证六份静态 HTML、完整的本地表单字段，以及后端不可用时六页仍能正常打开。此脚本启动临时生产服务，检查完成后关闭。全站共用的账户及购物车状态仍通过各自接口获取。

## 博客

博客通过 WPGraphQL 读取 WordPress 已发布且未设置密码的文章。桌面列表为左图右文，手机改为上下排列，每页 5 篇，使用 Previous / Next 游标分页。分类名称链接到 `/blog?category={slug}`，支持直接访问及分享筛选地址。文章包含封面、标题、作者、日期、分类、摘要、正文与标签；未设置封面的文章采用文字布局。列表的 Most Discussed 与详情的 Popular Posts 按后台已批准评论数降序读取，详情推荐排除当前文章。正文支持 WordPress 标题、图片、列表、引用和表格，宽表格可横向滚动。Share 优先调用设备分享功能，浏览器不支持时复制文章链接。

公开 BlogList、BlogArticle 查询复用商品目录的瞬时故障重试策略，每次请求超时 20 秒，连接重置、超时或 HTTP 502/503/504 后等待 200 毫秒重试一次，持续失败返回 503。GraphQL 查询错误直接报告。构建后执行 `node scripts/verify-blog-retry.mjs`，验证英语与法语列表、法语详情的故障恢复、次数上限、分类及前后游标参数和缺失文章 404。`node --experimental-strip-types scripts/verify-graphql-retry.mjs` 同时验证超时恢复及持续超时边界。

本机博客超时排查发现，PHP OPcache 的 128MB 缓存已满，剩余 336 字节，累计命中率约 2%。同时 WPML 多币种对内网请求调用外部 IP 定位，叠加 PHP 请求积压后，列表和账户接口出现超时。本机已在 `C:\Users\samla\Local Sites\store\conf\php\php.ini.hbs` 持久化以下设置，并通过 Local 重启 `store` 站点使其生效。Windows 使用独立缓存标识。

```ini
opcache.memory_consumption=256
opcache.interned_strings_buffer=32
opcache.max_accelerated_files=20000
opcache.cache_id=wokiee-store-c33RNfGNS
```

修复后连续导航验收中，OPcache 已缓存 6351 个 PHP 文件，剩余约 79MB，命中率约 94%，`cache_full` 为 false。真实法语列表、分类筛选及账户接口复测均返回 200，列表约 3.4 至 4.9 秒；这些耗时仅代表本机此次测试。真实浏览器验证桌面列表、文章详情、快速返回后的手机列表、并发购物车与账户初始化通过。

`wokiee-storefront.php` 为内网定位提供商店默认国家，修改后需同步到 WordPress 的 `wp-content/mu-plugins/`，本机已同步。配置本 README 的 Local PHP 环境和 `WORDPRESS_PATH` 后，执行 `scripts/verify-geolocation.php` 验证内网无外部请求、公网流程及已有定位结果。该验证仅读取配置。

在 WordPress 后台的「文章 → 写文章」维护内容，右侧设置特色图片、分类及标签后发布。摘要为空时使用 WordPress 自动生成的摘要。草稿、私密和密码保护文章不会出现在店面博客中，直接访问其详情返回 404。顶部、移动菜单及页脚已有 Blog 入口。

### 评论配置

文章正文返回后，浏览器通过同源 `/api/blog/comments/{文章ID}` 独立读取评论，加载期间显示骨架屏。评论接口延迟或失败时，正文仍可正常阅读，评论区域提供重试。读取和提交继续携带当前账户的 HttpOnly Cookie，响应使用 `private, no-store`，每次访问实时读取后台。评论分页保留 `?cpage=`，禁用 JavaScript 时可点击 View comments，通过 `?comments=1` 在服务端渲染评论。

本机已将 [wokiee-blog.php](wordpress/wokiee-blog.php) 安装到 `wp-content/mu-plugins/`。迁移或更新时同步此文件，依赖 WordPress 原生评论功能。列表及正文使用 WPGraphQL，评论读取和提交使用插件的 REST 接口；浏览器只通过同源 `/api/blog/comments` 提交。姓名、邮箱、正文经过前后端校验，评论邮箱不在公开列表中返回。新评论进入待审核状态，已有的垃圾评论判定继续生效，后台「评论」可审核、回复、标记垃圾或删除，已批准内容按每页 10 条显示。店面按平铺列表展示已批准评论及后台回复。

关闭某篇文章的讨论权限会隐藏提交表单。WordPress「设置 → 讨论」要求登录时，游客显示登录入口，已登录店面用户沿用账户会话提交。相同邮箱一分钟内最多成功提交一次，并保留 WordPress 的重复评论及频率检查。失败保留输入，可再次尝试；发送期间按钮显示骨架。审核通知沿用 WordPress 的邮件配置。

### 演示与验收

本机新增 6 篇原创英文演示文章，slug 以 `sample-` 开头，涉及穿搭、牛仔裤、鞋履护理和配饰。图片复用现有 WordPress 示例商品媒体，文章正文和配图均用于验收，可在后台替换为正式内容。原有文章继续保留。

沿用本文的 Local PHP、php.ini 和数据库端口配置，执行 `scripts/seed-blog-posts.php` 可导入演示文章，需设置 `WORDPRESS_PATH`。脚本以 slug 识别文章，重复执行保留已有内容，使用 `_wokiee_sample_blog` 标记；加 `--repair-images` 只补齐带此标记且缺少特色图片的已有演示文章。

`node scripts/verify-blog.mjs` 需要 `PHP_BINARY`、`PHP_CONFIG`、`WORDPRESS_PATH` 及运行中的前端服务，可用 `STOREFRONT_URL` 覆盖地址。覆盖列表及前后分页、分类、空结果、404、六种屏宽、图片加载和分享复制。评论验收使用独立标记的临时文章，验证真实提交、后台待审核与审核后展示、输入及频率限制、关闭评论、草稿和密码保护、发送骨架与失败恢复，结束后清理自身测试文章和评论。截图保存到 `.astro/blog-*.png`。

## 商品评价

商品页显示已审核的 WooCommerce 评价、评分、图片和投票，列表每次加载 10 条。顾客可填写姓名、邮箱、评分及评价，最多上传 3 张 JPEG、PNG 或 WebP 图片，每张不超过 2 MB。新评价进入待审核状态，可在 WooCommerce 后台的评价管理中审核、删除，在评价编辑页查看图片。评价删除时一并删除其上传图片和投票。

评价表单使用可键盘操作的星级选择，照片可通过拖放或文件选择添加，并可逐张移除。评价提交成功后，姓名和邮箱保存在当前浏览器的 localStorage 中，后续填写评价时自动带出。清除浏览器网站数据会移除这些信息。

点击已发布评价中的照片，可在当前页面弹窗查看大图。弹窗按屏幕尺寸等比显示原图，支持关闭图标、点击遮罩或按 Esc 关闭，关闭后保留浏览位置并将焦点返回对应缩略图。列表继续使用缩略图，点击时才加载大图。

评价列表使用与表单一致的圆形星级图标。每个浏览器可用拇指图标给每条评价投票，按钮旁显示票数。再次点击可取消，也可切换投票。投票身份通过同源 HttpOnly Cookie 保持，清理 Cookie 或更换浏览器会视为新访客。

点击评价下方的对话图标可提交一级回复。回复只需姓名、邮箱和正文，可沿用当前浏览器保存的联系信息。新回复可在 WordPress 后台的「评论」中审核或管理，审核通过后会显示在原评价下方。回复不参与商品评分，提交权限与评价相同。

将 [wokiee-product-reviews.php](wordpress/wokiee-product-reviews.php) 安装到 WordPress `wp-content/mu-plugins/`。插件首次加载时创建投票数据表。前端通过同源接口连接 WordPress，需启用 WooCommerce 商品评价及对应商品的评论。若 WordPress 要求登录评论或 WooCommerce 仅允许已验证购买者评价，当前游客提交入口会隐藏。上传图片保存在 WordPress 媒体库，可由知道图片地址的人直接访问。

## 商品提问

商品详情的 **Ask a Question** 打开提问抽屉，顾客可填写姓名、邮箱、可选电话和问题。提交后，工单关联当前商品，顾客可以在抽屉内看到提交结果。

类目 FAQ 标题右侧同样提供 **Ask a Question**，复用商品页抽屉及 `/api/questions` 接口，通过 `categoryId` 关联当前商品类目。后台 **WooCommerce → Product Questions** 统一管理商品和类目工单，列表及详情标明 Product / Category，可跳转关联编辑页。状态、邮件回复、回复历史和失败草稿沿用同一逻辑。类目回复邮件包含类目名称及原问题，已有商品工单继续使用原关联。只有已配置有效 FAQ 的类目显示该入口。

将 [wokiee-product-questions.php](wordpress/wokiee-product-questions.php) 安装到 WordPress 的 `wp-content/mu-plugins/`，修改项目副本后同步该文件。本机使用相同路径。前端通过同源接口转发至 WordPress REST API，REST 地址由 `WORDPRESS_GRAPHQL_URL` 推导，要求 GraphQL 路径以 `/graphql` 结尾。

具有 `manage_woocommerce` 权限的人员可在 **WooCommerce → Product Questions** 查看、按状态筛选和管理工单，查看顾客信息、原问题及回复历史，标记 Open 或 Closed，并直接发送邮件。邮件包含回复内容、商品或类目名称和原问题，通过 WordPress `wp_mail` 及网站配置的邮件服务发送。发送成功表示邮件已交给邮件服务，实际投递取决于邮件服务配置。发送失败时后台保留回复草稿一小时。顾客通过邮箱继续回复时，邮件不会自动写回工单。

问题列表每行的 **Delete permanently** 和详情页底部的同名按钮支持删除商品及类目工单。点击后弹出确认，确认后永久删除问题及其回复历史，并返回列表显示成功提示。操作通过 POST 提交，校验后台权限、nonce 及工单类型，回复正在处理时暂缓删除。删除失败保留问题并显示错误。

提问数据保存在 WordPress 私有内容中，提交接口验证商品或类目关联及输入，并对相同邮箱设置一分钟间隔。请在生产环境配置并验证 WordPress 邮件服务。

沿用 Local PHP 环境设置 `WORDPRESS_PATH` 后执行 `scripts/verify-category-questions.php`，可验证类目提问、关联校验、限流、后台详情、回复历史、状态和原商品流程，同时覆盖列表与详情删除入口、权限及 nonce 拦截、回复锁、删除失败和数据清理。测试邮件通过钩子拦截，临时类目、商品和工单在结束时清理。

## 类目 FAQ

本机已安装 **Category FAQ** 字段组。在 **Products → Categories** 编辑具体类目，在 **Questions & Answers** 点击 **Add question** 添加 Question 和 Answer，支持增删及拖动排序，保存类目后生效。依赖 ACF Pro、WPGraphQL 和 WPGraphQL for ACF。

其他站点可在 **ACF → 工具 → 导入** 选择 [acf-category-faq.json](wordpress/acf-category-faq.json)。也可使用下方 Local PHP 环境配置执行 `scripts/setup-category-faq.php`，该脚本保留已有同 key 配置及内容。JSON 再次导入会更新同 key 字段组，请先核对已有自定义配置。

前端通过 `ProductCategory.categoryFaq.items` 读取问答，按后台顺序显示在该类目产品列表的分页下方。使用可键盘操作的折叠项，答案为纯文本并保留换行。空列表及不完整问答自动隐藏，单页或筛选无结果时仍可查看已配置的 FAQ。`/shop` 全部商品页没有对应类目，因此隐藏类目 FAQ。每个类目单独配置，子类目使用自己的问答。

`node scripts/verify-pagination.mjs` 同时验证 FAQ 位置、顺序、键盘展开收起、换行、文本安全及不同屏宽展示。类目提问使用模拟响应验证关联参数、发送骨架、失败保留输入、重试成功，以及 Escape 关闭和焦点返回。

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
3. 修改共用指南正文后，关联商品在内容缓存到期后的首次加载读取更新内容。清空商品关联后也按该有效期刷新入口。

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

### Astro Audit 与图片优化

商品主图、缩略图、变体选项、商品卡、首页分类、博客封面、信息页及页脚图片共用 `src/components/StoreImage.astro`，通过 Astro `Image` 和 Sharp 输出 WebP。图库、收藏、对比及购物车中的动态图片通过 `src/lib/images.ts` 复用 Astro 图片服务。WordPress 博客正文、商品描述和尺码指南内的图片在浏览器初始化时接入同一服务，仅处理允许的图片域名。首屏图片优先加载，屏外图片延迟加载，`src/scripts/image-loading.ts` 在响应式布局或弹窗显隐变化时同步加载属性。

`astro.config.mjs` 允许优化 `WORDPRESS_GRAPHQL_URL` 对应域名及现有 Unsplash 图片域名。迁移 WordPress 后需要重新构建；如果媒体改用其他 CDN，需要将实际图片域名加入 `imageDomains` 后重新构建。Node 服务需要能访问图片源站并信任其 TLS 证书。本地静态照片通过模块导入参与 Astro 优化。

页脚商品入口读取后台真实分类，分类读取失败时保留 Shop all。Shop 菜单中的收藏、对比、订单和资料入口连接现有功能，尚未实现的模板演示项显示为普通文字。弹窗在打开后主动设置焦点，支持原有 Escape 关闭与焦点返回。

启动开发服务后执行 `node scripts/verify-audit.mjs`，默认连接 `http://127.0.0.1:4322`，可通过 `STOREFRONT_URL` 覆盖。脚本直接执行当前安装的 Astro Audit 无障碍与性能规则，覆盖桌面和手机页面、Shop 菜单、快速查看、图库和规格切换、尺码指南、商品提问，以及弹窗焦点与横向溢出。商品截图保存到 `.astro/audit-product-{宽度}.png`。商品、分类、博客内容读取真实后台，购物车、游客会话和评价列表使用模拟空数据，避免连续导航堆积后台请求。脚本不提交订单或表单。

构建后执行 `node scripts/verify-locale-routing.mjs`，分别在开发模式和生产模式启动独立进程，将 `/fr/about-us` 和 `/fr/` 作为冷启动首次请求，验证 HTTP 状态、HTML 语言、语言 Cookie、冲突偏好处理、刷新、语言切换及查询参数和锚点保留，同时检查未知页面、未知前缀的 404 与静态资源。测试使用临时模拟 GraphQL 后台和 Edge，不写入真实后台。

`node scripts/verify-skeletons.mjs` 在桌面和手机尺寸下拦截并延迟接口，验证账户各页、购物车页面和抽屉、评价摘要与提问按钮的骨架，以及成功、空数据、失败、重试和减少动态效果状态，截图保存到 `.astro/skeleton-*.png`。随后使用真实后端执行账户、购物车和评价的只读冒烟检查。提问提交使用模拟接口，整个脚本不写入后台数据或发送邮件。

`node scripts/verify-cart-ui.mjs` 使用模拟购物车数据验证桌面和手机布局、条款默认勾选及结账按钮联动、Cart 和 Mini Cart 的免运费进度、数量更新、订单备注暂存和横向溢出，并延迟数量增减及删除响应检查商品覆盖 loading、布局稳定、失败后保留原数量并恢复操作及数量减至零删除。布局截图写入 `.astro/cart-{宽度}.png`，数量更新及删除状态截图分别写入 `.astro/cart-updating-{page或drawer}-{宽度}.png` 和 `.astro/cart-removing-{page或drawer}-{宽度}.png`。

`node scripts/verify-product-cards.mjs` 验证商品卡片的普通与悬停状态、网格高度稳定、尺码及颜色组合、缺货禁用、列表和快速查看中的真实变体加购、收藏保持、对比、图库箭头和触屏操作，并检查五种屏宽。测试使用独立游客会话，截图写入 `.astro/product-card*.png`。

`node scripts/verify-wishlist.mjs` 验证旧收藏兼容、非列表页面打开、五种屏宽的右侧抽屉、键盘与遮罩关闭、真实简单商品和指定变体加购、失败重试、售罄禁用、移除及空状态、多标签页同步。测试使用独立游客会话，截图写入 `.astro/wishlist-*.png`。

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

本机 WooCommerce 原先启用了“即将上线”模式，本次对接已将 `woocommerce_coming_soon` 设置为 `no`，使游客可以进入结账页。本机 PayPal 插件已连接 Sandbox，PayPal 和信用卡网关已启用，正式收款前需在 WooCommerce 后台配置正式商户并完成实际付款验收。

当前依赖审计报告 7 项问题，其中 2 项 critical、4 项 high、1 项 moderate，涉及 Astro 4 及其依赖。修复方案包含核心依赖跨大版本升级，需要单独进行兼容性验证。此任务保留现有 Astro 主版本。

## 全站 SEO 审计

2027 年 1 月 1 日的 [SEO 审计报告](docs/seo-audit-2027-01-01/报告.md) 与 [验收清单](docs/seo-audit-2027-01-01/验收清单.md) 已保存。审计覆盖本机生产构建的五种语言入口、10 件商品、6 个商品类目、8 篇公开文章，以及信息页和交易账户入口，共抓取 216 个发现地址并执行 27 个诊断请求，另含 39 次浏览器页面检查与 6 次 Lighthouse 检测。

报告目录保留逐页 CSV、内链 CSV、JSON 原始结果和截图，另有 9 个补充请求用于核对全部 60 个不同站内链接目标。[整改报告](docs/seo-audit-2027-01-01/整改报告.md) 与验收清单记录后续修复和本机复测。正式域名的收录、搜索流量、真实用户指标与外链仍需线上平台数据验收。

生产服务运行后，可通过 `STOREFRONT_URL` 指定地址并执行 `node scripts/audit-seo.mjs` 重新生成只读检测结果，默认输出到 `.astro/seo-audit/`。`SEO_AUDIT_OUTPUT` 可指定其他目录。完整命令与检测边界见审计报告。

### SEO 配置与索引策略

部署前在 `.env` 或 Node 进程环境中设置 `SITE_URL`，值为实际前端 HTTPS origin，含协议且不含子路径、查询参数或凭据。构建配置和运行时 SEO 输出使用此值，修改后重新构建并重启服务。留空时使用请求 origin，便于本机测试。正式域名尚未填写时，HTTPS、域名归一及公网图片仍需上线验收。

`BaseLayout.astro` 统一输出唯一 canonical、description、robots、Open Graph 和 Twitter 字段。商品使用真实名称、描述与图片，类目使用后台描述或基于类目名称的摘要。正常目录分页独立 canonical；第一页、非法、重复及越界页码以 301 规范化。搜索、排序、库存、价格与属性筛选组合采用 `noindex, follow`，canonical 保留正常目录页码。博客分类采用 `noindex, follow` 和自身分类 canonical，前后游标分页分别 canonical，空的分类或游标页返回 404。交易、账户、密码、查单和退货申请页统一 noindex。错误页输出 noindex，HTTP 错误状态保持原样。

现有非英语页面的正文及模板翻译尚不完整，暂时 noindex 并从 sitemap 排除；真实公开译文文章保持可索引，输出绝对地址 hreflang，并在生成时校验目标为公开译文。完整翻译验收完成后，需要在对应页面明确传入 `translatedContent` 并同步 sitemap 的语言发布范围。

`(Sample)` 商品、`sample-*` 商品与类目、`Uncategorized` 类目及默认 Hello world 文章默认 noindex，继续保留现有访问和购物测试。普通文章按真实标题与发布状态处理。`SEO_INDEX_DEMO_CONTENT=true` 可显式允许示例商品和类目索引，默认关闭；默认 Hello world 文章及空类目继续排除。当前 10 件商品均属于演示内容，因此默认 sitemap 暂无商品详情。正式运营应先发布真实商品和已确认的目录内容，再复核索引清单。

`/robots.txt` 允许公开页面抓取，以便读取 noindex，并限制 `/api/`。`/sitemap.xml` 按当前公开目录及五种语言的真实文章分页生成，排除功能页、演示内容和未就绪的语言模板。后台故障时返回 503 及 Retry-After，避免将不完整结果作为成功 sitemap。正式上线后提交 GSC 并验证。

商品详情输出 Product/Offer 或 ProductGroup/hasVariant，价格、币种、库存和变体 ID 来自当前 WooCommerce 数据。`?variation={ID}` 可预选真实规格，canonical 指向商品主地址；缺货变体保留价格和缺货状态，禁用购买。面包屑输出 BreadcrumbList，文章输出 BlogPosting、后台作者和实际发布时间。JSON-LD 序列化转义 `<`，评分、组织资料、促销截止时间和政策属性需要真实资料后再加入。

图片通过 `StoreImage.astro` 输出 WebP、`srcset` 和 `sizes`，图库切换同步候选图片。字体使用 `@fontsource-variable/inter` 本地交付，预加载 Latin 可变字体并使用 `font-display: swap`。favicon 位于 `public/favicon.png`。parse5 是服务端 HTML 解析依赖。

构建并启动生产服务后运行 `node scripts/verify-seo.mjs`，默认地址为 `http://127.0.0.1:4337`，可用 `STOREFRONT_URL` 覆盖。脚本验证元信息、索引规则、规范跳转、语言链接、商品与文章 JSON-LD、全部 sitemap URL、规格深链接及三种屏宽的布局和订阅交互。结果默认写入 `.astro/seo-recheck/`，`SEO_VERIFY_OUTPUT` 可指定目录。浏览器购物车接口使用模拟空数据，脚本仅进行只读页面访问。
