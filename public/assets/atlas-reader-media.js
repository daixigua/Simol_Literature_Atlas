function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

let mathResources;
function loadMath() {
  if (!mathResources) {
    const stylesheet = node("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = new URL("./katex/katex.min.css", import.meta.url).href;
    document.head.append(stylesheet);
    mathResources = Promise.all([
      import("./katex/katex.mjs"),
      import("./katex/contrib/auto-render.mjs"),
      import("./katex/contrib/mhchem.mjs"),
    ]).catch(error => { mathResources = null; throw error; });
  }
  return mathResources;
}

async function formatMath(root) {
  try {
    const [{default:katex},{default:renderMathInElement}] = await loadMath();
    const options = {throwOnError:true, strict:"ignore", trust:false, maxExpand:1000, maxSize:30};
    renderMathInElement(root, {
      ...options,
      delimiters: [
        {left:"$$",right:"$$",display:true},
        {left:"\\[",right:"\\]",display:true},
        {left:"\\(",right:"\\)",display:false},
      ],
      ignoredTags: ["script","noscript","style","textarea","pre","code","option","math"],
      errorCallback: () => {},
    });
    for (const formula of root.querySelectorAll(".reader-formula")) {
      if (formula.querySelector(".katex, math") || /\\\[|\\\(|\$\$/.test(formula.textContent)) continue;
      try { katex.render(formula.textContent, formula, {...options,displayMode:true}); }
      catch { /* Preserve source formula when it cannot be rendered. */ }
    }
  } catch { /* The readable source text remains available. */ }
}

function setText(element, value) {
  // HTML comes only from the server's escaped, allowlisted JATS renderer.
  if (typeof value.html === "string") element.innerHTML = value.html;
  else element.textContent = value.text || "";
}

function tableNode(item) {
  let rows = item.rows;
  let caption = item.caption || "";
  if (!Array.isArray(rows)) {
    const lines = item.text.split(/\r?\n/);
    const match = /^\[Table:\s*(.*?)\]$/.exec(lines[0]);
    if (match) { caption = match[1]; lines.shift(); }
    if (!lines.some(line => line.includes("\t"))) return node("pre","reader-table",item.text);
    rows = lines.filter(line => line.trim()).map(line => line.split("\t").map(text => ({text})));
    const width = Math.max(...rows.map(row => row.length));
    for (const row of rows) {
      while (row.length < width) row.push({text:""});
    }
  }
  if (!rows.length) return node("p","reader-caption",caption || item.text);
  const wrapper = node("div","reader-table-wrap");
  const table = node("table","reader-formatted-table");
  if (caption) table.append(node("caption","",caption));
  const tbody = node("tbody");
  for (const row of rows) {
    const tr = node("tr");
    for (const cell of row) {
      const td = node(cell.header ? "th" : "td");
      setText(td,cell);
      if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
      if (cell.colspan > 1) td.colSpan = cell.colspan;
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  wrapper.append(table);
  return wrapper;
}

function labelKey(label) {
  const match = /^(?:fig(?:ure)?\.?\s*)([a-z]?\d+[a-z]?)/i.exec(label || "");
  return match ? match[1].toLowerCase() : "";
}

export function renderReaderDocument(content, documentData, title, documentUrl, english, signal) {
  const tr = (zh,en) => english ? en : zh;
  const body = [node("h2","",title)];
  if (Array.isArray(documentData.authors) && documentData.authors.length) {
    body.push(node("p","reader-meta",documentData.authors.join(", ")));
  }
  if (documentData.journal) body.push(node("p","reader-meta",documentData.journal));

  const hasSource = documentData.source_content?.length > 0;
  const note = node("p","reader-note",hasSource
    ? tr("原始 JATS 文献 · 保留章节、公式、表格及图注","Original JATS article · Preserves sections, equations, tables and captions")
    : tr("库内结构化文本 · 包含已提取的正文、公式、表格和图注","Structured library text · Includes extracted body, formulas, tables and captions"));
  body.push(note);
  const actions = node("div","reader-actions");
  body.push(actions);

  // Keep native JATS and extracted text available, and use the original PDF
  // for documents whose actual PDF is present in the collection.
  const textBody = node("section","reader-body");
  body.push(textBody);
  const inlineTargets = new Map();
  let gallery;
  let sourceButton;
  let sourceStatus;
  let sourceImages = [];
  let sourceLoaded = false;
  const localImages = documentData.figures || [];
  const imageBase = documentUrl.href;

  function figureNode(figure, remote, showCaption=true) {
    const wrapper = node("figure","reader-figure");
    const src = imageBase + (remote ? "/source-figure/" : "/figure/") + figure.id;
    const image = node("img","reader-figure-image");
    image.alt = figure.label || tr("文献原图","Article figure");
    image.loading = "lazy";
    image.src = src;
    const link = node("a");
    link.href = src;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.append(image);
    wrapper.append(link);
    image.addEventListener("error", () => link.replaceWith(node("p","muted",tr("原图暂时无法加载。","Figure could not be loaded."))));
    if (showCaption) {
      const caption = [figure.label,figure.caption].filter(Boolean).join(" · ");
      if (caption) wrapper.append(node("figcaption","reader-caption",caption));
    }
    return wrapper;
  }

  function insertFigures(figures, remote) {
    const unmatched = [];
    for (const figure of figures) {
      const target = inlineTargets.get(labelKey(figure.label));
      if (target) target.append(figureNode(figure,remote,false));
      else unmatched.push(figure);
    }
    if (unmatched.length) {
      if (!gallery) {
        gallery = node("details","reader-gallery");
        gallery.append(node("summary","",tr("原文图片","Article figures")));
        textBody.prepend(gallery);
      }
      for (const figure of unmatched) gallery.append(figureNode(figure,remote));
      gallery.firstElementChild.textContent = tr("原文图片","Article figures") + " (" + (gallery.children.length-1) + ")";
    }
  }

  function displayText(useSource) {
    const items = useSource ? documentData.source_content : documentData.content;
    inlineTargets.clear();
    gallery = null;
    const children = [];
    let abstractStarted = false;
    for (const item of items) {
      if (item.field === "title") continue;
      if (item.field === "abstract" && !abstractStarted) {
        children.push(node("h3","",tr("摘要","Abstract")));
        abstractStarted = true;
      }
      if (item.field === "table") { children.push(tableNode(item)); continue; }
      if (item.field === "figure_caption") {
        const block = node("div","reader-figure-block");
        const target = node("div","reader-figure-assets");
        const caption = node("p","reader-caption");
        setText(caption,item);
        block.append(target,caption);
        const key = labelKey(item.label || item.text);
        if (key && !inlineTargets.has(key)) inlineTargets.set(key,target);
        children.push(block);
        continue;
      }
      let tag = "p", className = "reader-paragraph";
      if (item.field === "section_heading") { tag = "h3"; className = "reader-section"; }
      if (item.field === "formula") { tag = "div"; className = "reader-formula"; }
      if (item.field === "algorithm") { tag = "pre"; className = "reader-algorithm"; }
      if (["caption","footnote"].includes(item.field)) className = "reader-caption";
      const itemNode = node(tag,className);
      setText(itemNode,item);
      children.push(itemNode);
    }
    textBody.replaceChildren(...children);
    insertFigures(localImages,false);
    insertFigures(sourceImages,true);
    formatMath(textBody);
  }

  let useSource = hasSource;
  if (hasSource) {
    const toggle = node("button","",tr("查看提取文本","View extracted text"));
    toggle.addEventListener("click", () => {
      useSource = !useSource;
      toggle.textContent = useSource ? tr("查看提取文本","View extracted text") : tr("查看原始结构","View original structure");
      note.textContent = useSource ? tr("原始 JATS 文献 · 保留章节、公式、表格及图注","Original JATS article · Preserves sections, equations, tables and captions") : tr("库内结构化文本","Structured library text");
      displayText(useSource);
    });
    actions.append(toggle);
  }
  if (localImages.length) {
    const jump = node("button","",tr("查看原图 ","View figures ") + "(" + localImages.length + ")");
    jump.addEventListener("click", () => {
      const first = textBody.querySelector(".reader-figure");
      if (first) {
        const details = first.closest("details");
        if (details) details.open = true;
        first.scrollIntoView({block:"start"});
      }
    });
    actions.append(jump);
  }
  if (documentData.has_source_figures) {
    sourceButton = node("button","",tr("查找来源原图 / PDF","Find source figures / PDF"));
    sourceStatus = node("span","muted");
    sourceStatus.setAttribute("role","status");
    sourceButton.addEventListener("click",async () => {
      if (sourceLoaded) return;
      sourceButton.disabled = true;
      sourceStatus.textContent = tr("正在查找…","Finding…");
      try {
        const response = await fetch(imageBase + "/source-figures",{signal});
        if (!response.ok) throw new Error("Cannot retrieve source figures");
        const data = await response.json();
        if (signal.aborted) return;
        sourceLoaded = true;
        if (data.has_pdf) {
          const pdf = node("button","",tr("阅读来源 PDF","Read source PDF"));
          pdf.addEventListener("click", () => showPDF(true));
          actions.append(pdf);
        }
        sourceImages = data.figures || [];
        insertFigures(sourceImages,true);
        if (gallery && sourceImages.length) gallery.open = true;
        sourceStatus.textContent = sourceImages.length
          ? tr("已找到 ","Found ") + sourceImages.length + tr(" 张原图"," figures")
          : tr("来源没有可读取的图像文件。","Source has no retrievable image files.");
      } catch {
        if (!signal.aborted) sourceStatus.textContent = tr("暂时无法加载，请重试。","Unable to load. Retry.");
      } finally {
        if (!sourceLoaded) sourceButton.disabled = false;
      }
    });
    actions.append(sourceButton,sourceStatus);
  }

  function showText() {
    content.classList.remove("reader-pdf-mode");
    content.replaceChildren(...body);
    content.scrollTop = 0;
  }

  function showPDF(remote=false) {
    const toolbar = node("div","reader-actions");
    const back = node("button","",tr("查看正文文本","View article text"));
    back.addEventListener("click", showText);
    const open = node("a","",tr("在新标签页打开 PDF","Open PDF in new tab"));
    open.href = imageBase + (remote ? "/source-pdf" : "/pdf");
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    toolbar.append(back,open);
    const iframe = node("iframe","reader-pdf");
    iframe.title = tr("原始 PDF","Original PDF");
    iframe.src = open.href;
    content.classList.add("reader-pdf-mode");
    content.replaceChildren(toolbar,iframe);
    content.scrollTop = 0;
  }

  if (documentData.has_pdf) {
    const pdf = node("button","",tr("阅读原始 PDF","Read original PDF"));
    pdf.addEventListener("click", () => showPDF());
    actions.prepend(pdf);
  }
  displayText(useSource);
  if (documentData.has_pdf && !hasSource) showPDF();
  else showText();
}
