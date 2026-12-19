const isEnglish = document.documentElement.lang === "en";
const localized = (zh, en) => isEnglish ? en : zh;

function displayPublicationDate(value) {
  if (!isEnglish || !value) return value;
  const match = /^(\d{4}) 年(?: (\d{1,2}) 月)?(?: (\d{1,2}) 日)?$/.exec(value);
  if (!match) return value;
  return match.slice(1).filter(Boolean).map(part => part.padStart(2, "0")).join("-");
}

export const scoreColumns = [
  "Technical difficulty", "Citation impact percentile", "Combined difficulty",
  "Technical difficulty tier", "Combined difficulty tier", "Scoring topic",
  "Corpus PageRank", "Citations within snapshot", "Citation percentile used in combined score",
  "Base-model difficulty", "Model-loss percentile", "Rare-term percentile",
  "Tokens-per-word percentile", "Sentence-length percentile", "Formula-density percentile",
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function addTerm(list, caption) {
  const term = element("dt", "simol-detail-caption", caption);
  const value = element("dd", "simol-detail-value");
  list.append(term, value);
  return value;
}

function safeLink(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function publicationContext(value) {
  try {
    return JSON.parse(value ?? "{}") ?? {};
  } catch {
    return {};
  }
}

const venueCaptions = new Map([
  ["preprint", localized("预印本平台", "Preprint server")],
  ["thesis", localized("授予单位", "Degree-granting institution")],
  ["series", localized("出版丛书", "Book series")],
]);

function publicationVenue(journal, info) {
  if (journal) return [localized("出版期刊", "Journal"), journal];
  const caption = venueCaptions.get(info.venue_kind);
  if (caption && info.venue_name) return [caption, info.venue_name];
  if (info.venue_kind === "book") return [localized("出版期刊", "Journal"), localized("不适用（图书）", "Not applicable (book)")];
  if (info.venue_kind === "book_section") return [localized("出版期刊", "Journal"), localized("不适用（图书章节）", "Not applicable (book chapter)")];
  return [localized("出版期刊", "Journal"), localized("原记录未提供", "Unavailable")];
}

export function mountDocumentDetails(anchor) {
  const header = element("section", "simol-document-header");
  header.setAttribute("aria-label", localized("文献基本信息", "Document details"));
  const title = element("h3", "simol-document-title");
  const abstract = element("p", "simol-document-abstract");
  abstract.dir = "auto";

  const toggle = element("button", "simol-abstract-toggle", localized("展开摘要", "Show full abstract"));
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");

  function setExpanded(value) {
    toggle.setAttribute("aria-expanded", String(value));
    abstract.classList.toggle("simol-abstract-collapsed", !value && !toggle.hidden);
    toggle.textContent = value ? localized("收起摘要", "Collapse abstract") : localized("展开摘要", "Show full abstract");
  }
  toggle.addEventListener("click", () => setExpanded(toggle.getAttribute("aria-expanded") !== "true"));

  const metadata = element("dl", "simol-document-metadata");
  const date = addTerm(metadata, localized("出版时间", "Publication date"));
  const journal = addTerm(metadata, localized("出版期刊", "Journal"));
  const link = addTerm(metadata, localized("原文链接", "Original article"));
  const linkAnchor = element("a", "simol-document-link");
  linkAnchor.target = "_blank";
  linkAnchor.rel = "noopener noreferrer";

  header.append(
    element("div", "simol-detail-caption", localized("文章标题", "Title")), title,
    element("div", "simol-detail-caption", localized("摘要", "Abstract")), abstract, toggle, metadata,
    element("h4", "simol-document-scoring", localized("评分", "Scores")),
  );
  anchor.before(header);
  const panel = anchor.parentElement;
  const stopMapWheel = event => event.stopPropagation();
  panel.addEventListener("wheel", stopMapWheel, { passive: true });
  let previousAbstract;
  let previousTitle;

  return {
    update(fields) {
      const text = fields.__document_abstract;
      title.textContent = fields.Title || localized("原记录未提供标题", "Title unavailable");
      const info = publicationContext(fields.__document_publication_context);
      date.textContent = displayPublicationDate(fields.__document_publication_date) || localized("原记录未提供", "Unavailable");
      date.title = [info.date_note === "原文首页与期刊官网均记载此出版日期。" ? localized("原文首页与期刊官网均记载此出版日期。", "The first page and the journal website list this publication date.") : info.date_note, info.date_source].filter(Boolean).join(" · ");
      date.previousElementSibling.textContent =
        info.venue_kind === "preprint" ? localized("发布日期", "Release date") : info.venue_kind === "thesis" ? localized("论文年份", "Thesis year") : localized("出版时间", "Publication date");
      const [venueCaption, venueValue] = publicationVenue(fields.Journal, info);
      journal.previousElementSibling.textContent = venueCaption;
      journal.textContent = venueValue;
      journal.title = info.venue_source || "";
      const url = safeLink(fields.__document_original_link)
        ?? (fields.Journal ? safeLink(info.venue_source) : null);
      const record = safeLink(fields["Publication URL"]);
      const fallback = ["openalex.org", "pubmed.ncbi.nlm.nih.gov"].includes(record?.hostname) ? record : null;
      if (url || fallback) {
        const destination = url ?? fallback;
        linkAnchor.href = destination.href;
        linkAnchor.title = destination.href;
        linkAnchor.textContent = url ? localized("打开原文", "Open original") : localized("查看文献记录", "View document record");
        link.replaceChildren(linkAnchor);
      } else {
        link.textContent = localized("原记录未提供", "Unavailable");
      }
      if (fields.Title !== previousTitle || text !== previousAbstract || !abstract.textContent) {
        abstract.textContent = text || localized("原记录未提供摘要。", "Abstract unavailable.");
        toggle.hidden = !text || text.length <= 240;
        setExpanded(false);
        panel.scrollTop = 0;
        previousTitle = fields.Title;
        previousAbstract = text;
      }
    },
    destroy() {
      panel.removeEventListener("wheel", stopMapWheel);
      header.remove();
    },
  };
}

export function keepDocumentDetailsInMap(map, tooltip, panel, point, offset) {
  const margin = 2;
  function position() {
    const bounds = map.getBoundingClientRect();
    panel.style.maxWidth = `${Math.min(680, Math.max(0, bounds.width - 2 * margin))}px`;
    panel.style.maxHeight = `${Math.min(720, Math.max(0, bounds.height - 2 * margin))}px`;
    const {width, height} = tooltip.getBoundingClientRect();
    const left = Math.min(Math.max(margin, point.x - width / 2), bounds.width - width - margin);
    const above = point.y - offset - height;
    const below = point.y + offset;
    const preferredTop = above >= margin ? above : below;
    const top = Math.max(margin, Math.min(preferredTop, bounds.height - height - margin));
    tooltip.style.left = `${Math.max(margin, left)}px`;
    tooltip.style.top = `${top}px`;
  }

  position();
  const observer = new ResizeObserver(position);
  observer.observe(map);
  observer.observe(tooltip);
  return () => observer.disconnect();
}
