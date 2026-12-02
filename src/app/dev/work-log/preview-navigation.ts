import { previewGroups, previews } from "./previews";

const styles = `<style>
body > .lab { display: none; }
.sf-preview-nav { flex: none; display: flex; align-items: center; gap: 8px; box-sizing: border-box; min-height: 52px; padding: 5px max(12px, calc((100% - 1240px)/2)); background: #191817; border-bottom: 1px solid #393632; color: #f4f0e9; font: 14px/1.35 system-ui,sans-serif; }
.sf-preview-nav a, .sf-preview-nav button { color: inherit; font: inherit; text-decoration: none; }
.sf-preview-home { margin-right: auto; font-weight: 600 !important; }
.sf-preview-nav button, .sf-preview-step { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 38px; border: 1px solid #48443e; border-radius: 7px; background: none; }
.sf-preview-nav button { min-width: 0; padding: 5px 10px; cursor: pointer; }
.sf-preview-nav button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sf-preview-nav svg { width: 15px; height: 15px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.sf-preview-step { flex: 0 0 38px; }
.sf-preview-nav :is(a,button):hover { background: #312e2b; }
.sf-preview-nav :is(a,button):focus-visible { outline: 2px solid #cfbcfa; outline-offset: 2px; }
#sf-preview-menu { inset: 50px max(10px, calc((100% - 1240px)/2)) auto auto; margin: 0; width: min(340px, calc(100vw - 20px)); max-height: calc(100dvh - 62px); overflow: auto; padding: 6px; box-sizing: border-box; background: #252320; color: #f4f0e9; border: 1px solid #514b44; border-radius: 10px; }
#sf-preview-menu h2 { padding: 8px 10px 4px; margin: 0; font: 600 12px/1.4 system-ui,sans-serif; color: #c1b9af; }
#sf-preview-menu section + section { margin-top: 5px; padding-top: 5px; border-top: 1px solid #403b36; }
#sf-preview-menu a { display: block; padding: 8px 10px; border-radius: 5px; }
#sf-preview-menu a[aria-current=page] { background: #3c3545; color: #e0d1ff; font-weight: 600; }
#sf-preview-menu a:focus-visible { outline-offset: -2px; }
@media(max-width:620px) {
 .sf-preview-nav { gap: 4px; min-height: 48px; padding: 2px 6px; }
 .sf-preview-home { display: none; }
 .sf-preview-nav button { flex: 1; justify-content: space-between; min-height: 44px; }
 .sf-preview-step { flex-basis: 44px; min-height: 44px; }
 #sf-preview-menu { inset-block-start: 48px; }
}
</style>`;

function chevron(direction: "left" | "right" | "down") {
  const path = { left: "m14 6-6 6 6 6", right: "m10 6 6 6-6 6", down: "m6 9 6 6 6-6" }[direction];
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
}

export function addPreviewNavigation(html: string, current: (typeof previews)[number]) {
  const index = previews.indexOf(current);
  const menu = previewGroups.map(({ label, items }) =>
    `<section><h2>${label}</h2>${items.map(item =>
      `<a href="${item.file}"${item === current ? ' aria-current="page"' : ''}>${item.label}</a>`
    ).join("")}</section>`
  ).join("");
  function step(offset: number, text: string, direction: "left" | "right") {
    const other = previews[(index + offset + previews.length) % previews.length];
    const title = `${text} · ${other.label}`;
    return `<a class="sf-preview-step" href="${other.file}" aria-label="${title}" title="${title}">${chevron(direction)}</a>`;
  }
  const nav = `<nav class="sf-preview-nav" aria-label="Перемикання макетів">
    <a class="sf-preview-home" href="/dev/work-log">Усі макети</a>
    <button type="button" popovertarget="sf-preview-menu" aria-label="Вибрати макет · ${current.label}"><span>${current.label}</span>${chevron("down")}</button>
    <div popover id="sf-preview-menu">${menu}</div>
    ${step(-1, "Попередній макет", "left")}${step(1, "Наступний макет", "right")}
  </nav>`;
  return html.replace("</head>", styles + "</head>").replace(/<body\b[^>]*>/, body => body + nav);
}
