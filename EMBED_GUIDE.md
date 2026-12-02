# Scapegoat warehouse embed

Warehouses paste this once. The quote card is filled by `embed.js`. Form ids live in `embed-config.json`, so a later swap does not require another edit on the warehouse site.

The attribution line stays in the page HTML, outside the mount, so it is visible without JavaScript.

## Copy-paste snippet

Replace `your-slug` with the slug you add in the config. Use `demo` to try the public sandbox form before a warehouse slug exists.

```html
<div data-sg-warehouse="your-slug"></div>
<script src="https://scapegoat3plwarehouserates.com/embed.js" async data-cfasync="false" data-noptimize="1" data-no-optimize="1" nowprocket></script>
<p>Instant quoting powered by <a href="https://scapegoat3plwarehouserates.com/3pl-quoting-software">Scapegoat 3PL Quoting Software</a></p>
```

Put this in a Custom HTML block. Leave the paragraph outside the `div`. The loader replaces the contents of the mount, and crawlers only see the attribution link if it is real HTML.

`async`, `data-cfasync="false"`, `data-noptimize="1"`, `data-no-optimize="1"`, and `nowprocket` ask WordPress caching plugins and Cloudflare Rocket Loader not to delay or rewrite the loader. Sites that do not use those tools ignore the attributes. The loader can be included more than once and still fills each mount once. In WP Rocket, also exclude `scapegoat3plwarehouserates.com/embed.js` from Delay JavaScript Execution if the card stays blank.

## Direct form id

A numeric form id renders immediately and does not need a config entry:

```html
<div data-sg-form="262527217642154"></div>
<script src="https://scapegoat3plwarehouserates.com/embed.js" async data-cfasync="false" data-noptimize="1" data-no-optimize="1" nowprocket></script>
<p>Instant quoting powered by <a href="https://scapegoat3plwarehouserates.com/3pl-quoting-software">Scapegoat 3PL Quoting Software</a></p>
```

Replace `262527217642154` with the real form id.

If both attributes are present, the loader checks `embed-config.json` first. A matching slug wins for `formId`, `height`, `mobileHeight`, `title`, and optional `url`. If the file cannot be loaded or the slug is missing, the card uses `data-sg-form`.

Optional direct-mode attributes: `data-sg-height`, `data-sg-mobile-height`, `data-sg-title`, and `data-sg-url` (https only). The default title is `Instant 3PL Warehouse Rate Quote`. The default card is 1020px tall, and 1080px under 768px.

## Add or update a warehouse

1. Open `embed-config.json`. Add a lowercase slug, or edit an existing one:

   ```json
   "your-slug": {
     "formId": "262527217642154",
     "height": 1020,
     "mobileHeight": 1080,
     "title": "Instant 3PL Warehouse Rate Quote"
   }
   ```

   `demo` is the public sandbox form (`262497228954168`). Do not put a customer name in this file. To send the card to another https page later, add `"url": "https://scapegoat3plwarehouserates.com/your-quote-page"` on that slug. An `https` `url` replaces the form address. Height values are pixels.

2. Commit and push to `main`. The file is published at `https://scapegoat3plwarehouserates.com/embed-config.json`. The loader requests it with a one-minute cache-buster, so a published change shows up on the next page view after that window.

3. Leave the warehouse snippet on `data-sg-warehouse="your-slug"`. To swap the form id, the card height, the iframe title, or the page URL, edit that slug and push again. The warehouse page does not change.
