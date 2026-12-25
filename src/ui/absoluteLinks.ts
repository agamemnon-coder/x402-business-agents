// A page drawn once and served one or more levels down (/answers/<slug>, /agents/<id>, /nl/cookies): its own relative
// links, scripts and fonts ("home", "assets/mona-sans.woff2") made absolute, so none of them resolves under the page's
// own folder and answers 404. One place for every such page (24 Dec 2026: the answer pages had missed it).
export const absoluteLinks = (html: string): string => html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
