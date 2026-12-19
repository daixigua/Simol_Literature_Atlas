const url = new URL(location.href);
const english = url.searchParams.get("lang") === "en";
const tr = (zh, en) => english ? en : zh;
document.documentElement.lang = english ? "en" : "zh-CN";
document.title = tr("SIMOL 文献筛选", "SIMOL Literature Browser");

const $ = id => document.getElementById(id);
const embedded = $("simple-embedded-data");
const inline = embedded ? JSON.parse(embedded.textContent) : null;
const readerEnabled = document.querySelector('meta[name="atlas-reader"]')?.content === "enabled";
// A shared library link supplies the access code in its fragment. Remove it
// from the address bar before saving the browser's ordinary filter state.
let sharedReaderCode = null;
if (readerEnabled && url.hash.startsWith("#reader=")) {
  sharedReaderCode = new URLSearchParams(url.hash.slice(1)).get("reader");
  url.hash = "";
  try { history.replaceState(null, "", url.href); } catch {}
}
async function loginReader(code, signal) {
  return fetch(new URL("./api/reader/login", location.href), {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({code}),
    signal,
  });
}
async function unlockSharedLink() {
  if (!sharedReaderCode) return;
  try {
    const response = await loginReader(sharedReaderCode);
    if (response.ok || response.status === 401) sharedReaderCode = null;
  } catch {
    // Keep the code in memory so opening a document can retry the connection.
  }
}

const labels = {
  "full-view": ["完整版", "Full atlas"], "page-title": ["文献筛选 · 简洁版", "Literature browser · Simple view"],
  "language-switch": ["English", "中文"], "filter-title": ["筛选条件", "Filters"],
  "reset": ["重置", "Reset"], "search-label": ["搜索标题或期刊", "Search titles or journals"],
  "add-filter": ["+ 添加筛选条件", "+ Add filter"], "filter-help": ["同时满足所有筛选条件。", "Match all filter conditions."],
  "sort-title": ["排序", "Sort"], "sort-label": ["排序依据", "Sort by"],
  "direction-label": ["排序方向", "Sort direction"], "results-title": ["筛选结果", "Results"],
  "prev": ["上一页", "Previous"], "next": ["下一页", "Next"],
  "reader-heading": ["文献阅读", "Article reader"], "close-reader": ["关闭", "Close"],
  "loading": ["正在加载文献数据…", "Loading literature…"],
};
for (const [id, pair] of Object.entries(labels)) $(id).textContent = tr(...pair);
$("language-switch").lang = english ? "zh-CN" : "en";
$("full-view").href = (inline ? "./jupyter.html" : "./index.html") + (english ? "?lang=en" : "");
$("search").placeholder = tr("输入关键词", "Enter keywords");
$("sort-direction").options[0].textContent = tr("从高到低 / Z–A", "Highest first / Z–A");
$("sort-direction").options[1].textContent = tr("从低到高 / A–Z", "Lowest first / A–Z");
$("pages").setAttribute("aria-label", tr("分页", "Pagination"));

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function option(value, text) {
  const item = element("option", "", text);
  item.value = value;
  return item;
}
async function packed(name) {
  let bytes;
  if (inline) {
    bytes = Uint8Array.from(atob(inline[name]), character => character.charCodeAt(0));
  } else {
    const response = await fetch(new URL("./data/simple/" + name, location.href));
    if (!response.ok) throw new Error("HTTP " + response.status);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (bytes[0] === 31 && bytes[1] === 139) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
const numberFormat = new Intl.NumberFormat(english ? "en" : "zh-CN", {maximumFractionDigits: 6});
const count = n => n.toLocaleString(english ? "en" : "zh-CN");
const missing = value => value === null || value === undefined || value === "";
const missingLabel = tr("缺失", "Missing");

// Keep the decoder on this site. A small preview can paint before PDF.js is ready.
const pdfRoot = new URL("./pdfjs-6.5.438/", import.meta.url).href;
let decoder;
function loadDecoder() {
  if (!decoder) decoder = import(pdfRoot + "pdf.min.mjs").then(async lib => {
    lib.GlobalWorkerOptions.workerSrc = pdfRoot + "pdf.worker.min.mjs";
    const worker = new lib.PDFWorker();
    await worker.promise;
    return {lib, worker};
  }).catch(error => {decoder = null; throw error;});
  return decoder;
}
const saveData = Boolean(navigator.connection?.saveData);

function showPages(content, base, info, first, controller) {
  const signal = controller.signal;
  const toolbar = element("div", "pdf-tools");
  const scroller = element("div", "paper-scroll");
  scroller.tabIndex = 0;
  scroller.setAttribute("role","region");
  scroller.setAttribute("aria-label",tr("文献页面","Article pages"));
  const stack = element("div", "paper-stack");
  scroller.append(stack);
  let current = 1, zoom = 100, idle, tick, reshape;
  const workers = new Map();
  function tool(label, hint, fn) {
    const button = element("button", "", label);
    button.type = "button";
    button.title = hint;
    button.setAttribute("aria-label",hint);
    button.onclick = fn;
    return button;
  }
  const pageNum = element("input", "pdf-number");
  pageNum.type="number"; pageNum.min=1; pageNum.max=info.pages; pageNum.value=1;
  pageNum.setAttribute("aria-label",tr("跳至第几页","Jump to page"));
  const prev = tool("‹",tr("上一页","Previous page"),()=>go(current-1));
  const next = tool("›",tr("下一页","Next page"),()=>go(current+1));
  const out = tool("−",tr("缩小","Zoom out"),()=>scale(zoom-25));
  const fit = tool("100%",tr("适合宽度","Fit width"),()=>scale(100));
  const plus = tool("+",tr("放大","Zoom in"),()=>scale(zoom+25));
  const quality = element("span","pdf-quality");
  const wide = tool(tr("大屏","Expand"),tr("切换大屏阅读","Toggle wide view"),()=>{
    $("reader-panel").classList.toggle("reader-wide");
    const expanded=$("reader-panel").classList.contains("reader-wide");
    wide.setAttribute("aria-pressed",String(expanded));
    wide.textContent=expanded?tr("还原","Restore"):tr("大屏","Expand");
  });
  if ($("reader-panel").classList.contains("reader-wide")) wide.textContent=tr("还原","Restore");
  toolbar.append(prev,pageNum,element("span","pdf-total","/ "+info.pages),next,out,fit,plus,quality,wide);
  const pages = [null];
  for (let i=1;i<=info.pages;i++) {
    const paper = element("div","paper");
    paper.dataset.page=i;
    paper.setAttribute("aria-label",tr("第 "+i+" 页","Page "+i));
    stack.append(paper);
    pages.push(paper);
  }
  content.append(toolbar,scroller);
  const active = (i, job) => !signal.aborted && workers.get(i)===job;
  function stop(i) {
    const job = workers.get(i);
    if (!job) return;
    workers.delete(i);
    job.abort.abort();
    job.task?.cancel();
    if (job.url) URL.revokeObjectURL(job.url);
    pages[i].replaceChildren();
  }
  function preview(i) {
    if (i<1 || i>info.pages || signal.aborted || workers.has(i)) return;
    const job = {abort:new AbortController()};
    workers.set(i,job);
    const box = pages[i];
    const load = async () => {
      let blob;
      if (i===1 && first) {blob=first; first=null;}
      else {
        const r=await fetch(base+"/preview/"+i, {signal:job.abort.signal,priority: i===current ? "high" : "low"});
        if (!r.ok || r.headers.get("X-Reader-Revision")!==info.revision) throw Error("preview");
        blob=await r.blob();
      }
      if (!active(i,job)) return;
      const img=element("img","page-preview");
      img.alt=box.getAttribute("aria-label");
      job.url=URL.createObjectURL(blob);
      img.src=job.url;
      await img.decode();
      if (!active(i,job)) return;
      if (i===1) stack.style.setProperty("--page-ratio",img.naturalWidth+"/"+img.naturalHeight);
      box.style.aspectRatio=img.naturalWidth+"/"+img.naturalHeight;
      if (!job.ready) box.replaceChildren(img);
      if (i===current) schedule(40);
    };
    load().catch(()=>{
      if (!active(i,job) || job.ready) return;
      box.replaceChildren(tool(tr("重新加载本页","Retry page"),tr("重新加载本页","Retry page"),()=>{
        stop(i); preview(i); schedule();
      }));
    });
  }
  async function sharpen(i) {
    const job=workers.get(i), box=pages[i];
    if (!job || job.busy || !box.clientWidth) return;
    const width=box.clientWidth;
    if (job.ready && job.width===width) {
      quality.textContent=tr("高清","HD");
      return;
    }
    job.busy=true;
    let pdf;
    try {
      const {lib,worker}=await loadDecoder();
      if (!active(i,job) || current!==i) return;
      const r=await fetch(base+"/page/"+i,{signal:job.abort.signal,priority:"high"});
      if (!r.ok || r.headers.get("X-Reader-Revision")!==info.revision) throw Error("page");
      const data=await r.arrayBuffer();
      if (!active(i,job)) return;
      pdf=lib.getDocument({data,worker,isEvalSupported:false,enableXfa:false,
        cMapUrl:pdfRoot+"cmaps/", cMapPacked:true, standardFontDataUrl:pdfRoot+"standard_fonts/",
        wasmUrl:pdfRoot+"wasm/",iccUrl:pdfRoot+"iccs/"});
      const doc=await pdf.promise;
      const page=await doc.getPage(1);
      if (!active(i,job)) return;
      const size=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:width/size.width});
      const ratio=Math.min(Math.max(devicePixelRatio,1.65),2.5,Math.sqrt(9000000/(width*viewport.height)));
      const canvas=element("canvas","pdf-canvas");
      canvas.width=Math.ceil(width*ratio);
      canvas.height=Math.ceil(viewport.height*ratio);
      job.task=page.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0]});
      await job.task.promise;
      if (!active(i,job)) return;
      const layer=element("div","pdf-text");
      layer.style.setProperty("--total-scale-factor",viewport.scale*viewport.userUnit);
      layer.style.setProperty("--scale-round-x","1px");
      layer.style.setProperty("--scale-round-y","1px");
      box.style.aspectRatio=size.width+"/"+size.height;
      box.replaceChildren(canvas,layer);
      job.ready=true;
      job.width=width;
      if (i===current) quality.textContent=tr("高清","HD");
      await new lib.TextLayer({textContentSource:page.streamTextContent(),container:layer,viewport}).render();
    } catch {
      if (active(i,job) && i===current && !job.ready) quality.textContent=tr("预览","Preview");
    } finally {
      job.busy=false;
      job.task=null;
      if (pdf) await pdf.destroy().catch(()=>{});
      if (active(i,job) && i===current && box.clientWidth!==width) schedule();
    }
  }
  function schedule(delay=160) {
    clearTimeout(idle);
    if (signal.aborted) return;
    idle=setTimeout(()=>{
      if (!saveData) {preview(current+1);preview(current-1);}
      sharpen(current);
    },delay);
  }
  function update(i) {
    current=i;
    if (document.activeElement!==pageNum) pageNum.value=i;
    prev.disabled=i===1;
    next.disabled=i===info.pages;
    quality.textContent=workers.get(i)?.ready ? tr("高清","HD") : tr("预览","Preview");
    for (const n of workers.keys()) if (Math.abs(n-i)>1) stop(n);
    preview(i);
    schedule();
  }
  function go(n) {
    const i=Math.min(info.pages,Math.max(1,Math.round(Number(n)||1)));
    pageNum.value=i;
    scroller.scrollTop=pages[i].offsetTop;
    update(i);
  }
  function scale(value) {
    zoom=Math.min(300,Math.max(50,value));
    out.disabled=zoom===50;plus.disabled=zoom===300;
    fit.textContent=zoom+"%";
    const page=pages[current];
    const position=(scroller.scrollTop-page.offsetTop)/page.offsetHeight;
    stack.style.width=zoom+"%";
    scroller.scrollTop=page.offsetTop+page.offsetHeight*position;
    scroller.scrollLeft=(scroller.scrollWidth-scroller.clientWidth)/2;
    schedule();
  }
  pageNum.onchange=()=>go(pageNum.value);
  pageNum.onkeydown=e=>{if(e.key==="Enter")pageNum.blur();};
  scroller.onkeydown=e=>{
    if (e.key==="ArrowRight" || e.key==="ArrowLeft") {
      e.preventDefault();go(current+(e.key==="ArrowRight"?1:-1));
    }
  };
  scroller.onscroll=()=>{
    if (tick) return;
    tick=requestAnimationFrame(()=>{
      tick=0;
      const mid=scroller.scrollTop+Math.min(scroller.clientHeight*.4, pages[current].offsetHeight*.5);
      let i=current;
      while (i>1 && pages[i].offsetTop>mid) i--;
      while (i<info.pages && pages[i+1].offsetTop<=mid) i++;
      if (i!==current) update(i);
      else schedule();
    });
  };
  const resize=new ResizeObserver(()=>{
    clearTimeout(reshape);reshape=setTimeout(schedule,150);
  });
  resize.observe(scroller);
  signal.addEventListener("abort",()=>{
    resize.disconnect();clearTimeout(reshape);clearTimeout(idle);cancelAnimationFrame(tick);
    for (const n of workers.keys()) stop(n);
  },{once:true});
  update(1);
  scroller.focus({preventScroll:true});
}

async function start() {
  const pickerUrl = inline ? URL.createObjectURL(new Blob([inline.picker], {type:"text/javascript"})) : new URL("./atlas-color-picker.js", import.meta.url);
  const [{fieldOptions, atlasValue}, data] = await Promise.all([import(pickerUrl), packed("index.json.packed"), unlockSharedLink()]);
  if (inline) URL.revokeObjectURL(pickerUrl);
  const {columns, rows, abstractChunkSize} = data;
  const index = new Map(columns.map((name, i) => [name, i]));
  const get = (row, field) => row[index.get(field)];
  const categoryFields = new Set(["Technical difficulty tier", "Combined difficulty tier", "Scoring topic"]);
  const integerFields = new Set(["Publication year", "Citations within snapshot"]);
  const fields = fieldOptions(columns.slice(6, -1).filter(name => name !== "Corpus source and discipline").map(name => ({
    name, jsType: categoryFields.has(name) ? "string" : "number",
    type: categoryFields.has(name) ? "VARCHAR" : integerFields.has(name) ? "INTEGER" : "DOUBLE",
  })));
  const names = new Map(fields.map(field => [field.value, field.label.replace(/（[^）]*）$| \([^)]*\)$/g, "")]));
  names.set("Title", tr("文章标题", "Title"));
  const fieldName = name => names.get(name) || name;
  const format = (field, value) => {
    if (missing(value)) return missingLabel;
    if (typeof value === "number") {
      if (field === "Publication year") return String(value);
      return value !== 0 && Math.abs(value) < 0.000001 ? value.toExponential(4) : numberFormat.format(value);
    }
    return atlasValue(field, value);
  };
  const tierOrder = ["Easy", "Medium", "Hard"];
  function compare(field, a, b) {
    if (typeof a === "number") return a - b;
    if (field.endsWith(" difficulty tier")) return tierOrder.indexOf(a) - tierOrder.indexOf(b);
    return format(field,a).localeCompare(format(field,b),document.documentElement.lang);
  }
  const categoryChoices = new Map([...categoryFields].map(field => [
    field, [...new Set(rows.map(row => get(row, field)).filter(value => !missing(value)))]
      .sort((a,b) => compare(field,a,b)),
  ]));
  function populateFields(select, includeTitle = false) {
    for (const field of fields) {
      const item = option(field.value, field.label + (field.suffix ? " -- " + field.suffix : ""));
      if (field.primary) item.style.fontWeight = "bold";
      select.append(item);
    }
    if (includeTitle) select.append(option("Title", fieldName("Title")));
  }
  const defaultState = () => ({search:"", filters:[], sort:"Combined difficulty", direction:"desc", page:0});
  let state = defaultState();
  try {
    const saved = JSON.parse(decodeURIComponent(url.hash.slice(1)));
    if (typeof saved.search === "string") state.search = saved.search;
    if (readerEnabled && ["y", "r"].includes(saved.pdfKind)) state.pdfKind = saved.pdfKind;
    if (names.has(saved.sort)) state.sort = saved.sort;
    if (saved.direction === "asc") state.direction = "asc";
    if (Array.isArray(saved.filters)) state.filters = saved.filters.filter(f => f && names.has(f.field) && f.field !== "Title").map(f => ({
      field:f.field, value:typeof f.value === "string" ? f.value : "", mode:["range","present","missing"].includes(f.mode) ? f.mode : "range",
      min:typeof f.min === "string" ? f.min : "", max:typeof f.max === "string" ? f.max : "",
    }));
    if (Number.isSafeInteger(saved.page) && saved.page >= 0) state.page = saved.page;
  } catch {}
  const newFilter = field => ({field, value:"", mode:"range", min:"", max:""});
  function saveState() {
    const next = new URL(location.href);
    next.hash = encodeURIComponent(JSON.stringify(state));
    try { history.replaceState(null, "", next.href); } catch {}
    if (english) next.searchParams.delete("lang");
    else next.searchParams.set("lang", "en");
    $("language-switch").href = next.href;
  }
  function changed() { state.page = 0; render(); }
  function buildFilters() {
    const boxes = state.filters.map((filter, position) => {
      const box = element("div", "filter");
      const row = element("div", "filter-row");
      const select = element("select");
      select.setAttribute("aria-label", tr("筛选字段", "Filter field") + " " + (position + 1));
      populateFields(select);
      select.value = filter.field;
      select.addEventListener("change", () => { state.filters[position] = newFilter(select.value); buildFilters(); changed(); });
      const remove = element("button", "remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", tr("删除筛选条件", "Remove filter") + " " + (position + 1));
      remove.addEventListener("click", () => {state.filters.splice(position, 1); buildFilters(); changed();});
      row.append(select, remove);
      box.append(row);
      if (categoryFields.has(filter.field)) {
        const label = element("label", "", tr("类别", "Category"));
        label.htmlFor = "category-" + position;
        const input = element("select");
        input.id = label.htmlFor;
        input.append(option("", tr("不限", "Any")), option("missing", missingLabel));
        for (const value of categoryChoices.get(filter.field)) input.append(option("value:" + value, format(filter.field, value)));
        input.value = filter.value;
        if (input.selectedIndex < 0) {filter.value = ""; input.value = "";}
        input.addEventListener("change", () => {filter.value = input.value; changed();});
        box.append(label, input);
      } else {
        const label = element("label", "", tr("数值条件", "Value condition"));
        label.htmlFor = "mode-" + position;
        const input = element("select");
        input.id = label.htmlFor;
        input.append(option("range", tr("数值范围", "Range")), option("present", tr("有数值", "Has value")), option("missing", missingLabel));
        input.value = filter.mode;
        input.addEventListener("change", () => {filter.mode = input.value; buildFilters(); changed();});
        box.append(label,input);
        if (filter.mode === "range") {
          const bounds = element("div", "bounds");
          for (const [key, name] of [["min",tr("最小值（含）","Min (inclusive)")],["max",tr("最大值（含）","Max (inclusive)")]]) {
            const wrapper = element("div");
            const label = element("label","",name);
            const bound = element("input");
            bound.id = key + "-" + position;
            label.htmlFor = bound.id;
            bound.type = "number";
            bound.step = "any";
            bound.placeholder = tr("不限","Any");
            bound.value = filter[key];
            bound.addEventListener("input", () => {filter[key] = bound.value; changed();});
            wrapper.append(label,bound);
            bounds.append(wrapper);
          }
          box.append(bounds);
        }
      }
      return box;
    });
    $("filters").replaceChildren(...boxes);
  }
  const active = filter => categoryFields.has(filter.field) ? !!filter.value : filter.mode !== "range" || !!(filter.min || filter.max);
  function matches(row, filter) {
    const value = get(row, filter.field);
    if (categoryFields.has(filter.field)) return filter.value === "missing" ? missing(value) : filter.value === "value:" + value;
    if (filter.mode === "missing") return missing(value);
    if (missing(value)) return false;
    if (filter.mode === "present") return true;
    return (!filter.min || value >= Number(filter.min)) && (!filter.max || value <= Number(filter.max));
  }
  function describe(filter) {
    const name = fieldName(filter.field);
    if (categoryFields.has(filter.field)) return name + " = " + (filter.value === "missing" ? missingLabel : format(filter.field,filter.value.slice(6)));
    if (filter.mode === "missing") return name + " = " + missingLabel;
    if (filter.mode === "present") return name + " · " + tr("有数值","Has value");
    return [filter.min && filter.min + " ≤", name, filter.max && "≤ " + filter.max].filter(Boolean).join(" ");
  }
  const abstracts = new Map();
  async function fullAbstract(row) {
    const id = get(row, "__row_index__");
    const chunk = Math.floor(id / abstractChunkSize);
    if (!abstracts.has(chunk)) {
      const promise = packed("abstracts-" + String(chunk).padStart(3,"0") + ".json.packed");
      abstracts.set(chunk,promise);
      promise.catch(() => abstracts.delete(chunk));
    }
    return (await abstracts.get(chunk))[id % abstractChunkSize];
  }
  function safeUrl(value) {
    try {
      const parsed = new URL(value);
      if (["http:","https:"].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed;
    } catch {}
    return null;
  }
  let readerRequest;
  let pdfStates = "";
  const pdfKind = element("select");
  const pdfLabel = element("label", "pdf-only");
  const pdfNames = {
    y: tr("来源 PDF（含作者稿）", "Source PDFs incl. manuscripts"),
    r: tr("重建 PDF", "Reconstructed PDFs"),
  };
  pdfLabel.hidden = true;
  pdfLabel.append(tr("PDF 版本", "PDF edition"), pdfKind);
  $("search").after(pdfLabel);
  pdfKind.addEventListener("change", () => {state.pdfKind = pdfKind.value; changed();});
  const pdfState = row => pdfStates[get(row,"__row_index__")];
  async function refreshPdfs() {
    if (!readerEnabled) return;
    try {
      const res = await fetch(new URL("./api/reader/pdfs", location.href));
      if (!res.ok) return;
      const {states} = await res.json();
      if (typeof states !== "string" || states.length !== rows.length || states === pdfStates) return;
      pdfStates = states;
      if (!saveData && !decoder) {
        const warm=()=>loadDecoder().catch(()=>{});
        if (window.requestIdleCallback) requestIdleCallback(warm,{timeout:2500});
        else setTimeout(warm,600);
      }
      pdfKind.replaceChildren(option("", tr("全部文献", "All articles") + " · " + count(rows.length)),
        ...Object.entries(pdfNames).map(([id, label]) => option(id, label + " · " + count(states.split(id).length - 1))));
      pdfLabel.hidden = false;
      pdfKind.value = state.pdfKind || "";
      render();
    } catch { /* The main catalog remains available during a library outage. */ }
  }
  function closeReader() {
    readerRequest?.abort();
    $("reader-content").replaceChildren();
    $("reader-panel").classList.remove("reader-wide");
    $("reader-panel").hidden = true;
    $("browser").classList.remove("reader-open");
  }
  $("close-reader").addEventListener("click", closeReader);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !$("reader-panel").hidden) closeReader();
  });

  function requestReaderCode(row, controller) {
    const content = $("reader-content");
    const form = element("form", "reader-login");
    const label = element("label", "", tr("实验室全文访问码", "Library access code"));
    label.htmlFor = "reader-access-code";
    const input = element("input");
    input.id = label.htmlFor;
    input.type = "password";
    input.autocomplete = "current-password";
    input.required = true;
    const submit = element("button", "", tr("解锁全文", "Unlock full text"));
    submit.type = "submit";
    const status = element("p", "muted");
    status.setAttribute("role", "status");
    form.append(label, input, submit, status);
    content.replaceChildren(element("h2", "", get(row,"Title")),
      element("p", "", tr("首次阅读请输入组内共享访问码。浏览器会记住访问状态 30 天。", "Enter the shared lab access code. This browser will remember access for 30 days.")), form);
    input.focus();
    form.addEventListener("submit", async event => {
      event.preventDefault();
      submit.disabled = true;
      status.textContent = tr("正在验证…", "Checking…");
      try {
        const response = await loginReader(input.value.trim(), controller.signal);
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          status.textContent = tr("访问码不正确，请重试。", "Incorrect access code. Try again.");
          input.select();
        } else if (response.ok) {
          input.value = "";
          refreshPdfs();
          await openReader(row);
        } else {
          throw new Error("HTTP " + response.status);
        }
      } catch (error) {
        if (!controller.signal.aborted) status.textContent = tr("验证失败，请重试。", "Unable to verify. Try again.");
      } finally {
        submit.disabled = false;
      }
    });
  }

  async function openReader(row) {
    readerRequest?.abort();
    const controller = new AbortController();
    readerRequest = controller;
    const panel = $("reader-panel");
    const content = $("reader-content");
    $("browser").classList.add("reader-open");
    panel.hidden = false;
    content.classList.remove("reader-pdf-mode");
    content.replaceChildren(element("h2", "", get(row,"Title")),
      element("p", "muted", pdfState(row) === "p" ? tr("正在优先获取并核验原文 PDF…", "Fetching and verifying this PDF…") : tr("正在读取 PDF…", "Loading article PDF…")));
    content.scrollTop = 0;
    try {
      const documentUrl = new URL("./api/document/" + get(row,"__row_index__"), location.href);
      const previewUrl = documentUrl.href + "/preview/1";
      const firstRequest = () => fetch(previewUrl, {signal: controller.signal, priority:"high"});
      let response = await firstRequest();
      if (response.status === 401 && sharedReaderCode) {
        await unlockSharedLink();
        if (controller.signal.aborted) return;
        response = await firstRequest();
      }
      if (response.status === 401) {
        if (!controller.signal.aborted) requestReaderCode(row, controller);
        return;
      }
      let first = null, documentData;
      if (response.ok && response.headers.get("X-Reader-Info")) {
        documentData = JSON.parse(response.headers.get("X-Reader-Info"));
        first = await response.blob();
      } else {
        // A missing derivative or an older origin still has the native PDF route.
        response = await fetch(documentUrl, {signal: controller.signal});
        if (!response.ok) throw new Error("HTTP " + response.status);
        documentData = await response.json();
      }
      if (controller.signal.aborted) return;
      if (pdfState(row) === "p" && !documentData.pending) refreshPdfs();
      if (!documentData.has_pdf) {
        const message = documentData.pending
          ? tr("这篇文献的 PDF 正在收集中，请稍后再查看。", "This PDF is still being collected. Please check again later.")
          : tr("暂未找到可用的原文 PDF。", "No original PDF is currently available.");
        const retry = element("button", "", tr("重新检查", "Check again"));
        retry.addEventListener("click", () => { refreshPdfs(); openReader(row); });
        const actions = element("div", "reader-actions");
        const original = safeUrl(get(row,"__document_original_link")) || safeUrl(get(row,"Publication URL"));
        if (original) {
          const link = element("a", "button", tr("查看文献来源", "View article source"));
          link.href = original.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          actions.append(link);
        }
        actions.append(retry);
        content.replaceChildren(element("h2", "", get(row,"Title")), element("p", "pdf-message", message), actions);
        return;
      }
      const pdf = documentUrl.href + "/pdf";
      const actions = element("div", "reader-actions");
      const full = element("a", "button", tr("在新标签页打开 PDF", "Open PDF in new tab"));
      full.href = first ? documentUrl.href + "/stream" : pdf;
      const original = element("a","button",tr("下载 PDF","Download PDF"));
      original.href = pdf;
      original.download = documentData.version === "reconstructed" ? "reconstructed.pdf" : "article.pdf";
      original.target = "_blank";
      original.rel = "noopener noreferrer";
      full.target = "_blank";
      full.rel = "noopener noreferrer";
      const details = [];
      if (documentData.pages) details.push(tr(documentData.pages + " 页", documentData.pages + " pages"));
      if (documentData.version === "acceptedVersion") details.push(tr("作者接受稿", "Accepted manuscript"));
      if (documentData.version === "submittedVersion") details.push(tr("投稿稿或预印本", "Submitted manuscript or preprint"));
      if (documentData.version === "repository") details.push(tr("存档版本", "Repository copy"));
      if (documentData.version === "reconstructed") {
        details.push(tr("重建 PDF", "Reconstructed PDF"), documentData.source);
        const notes = [tr("页码、版式可能与原刊不同", "Pagination and layout may differ from the original")];
        if (documentData.missing_figures) notes.push(tr(documentData.missing_figures + " 处缺原图", documentData.missing_figures + " missing figures"));
        if (documentData.missing_formulas) notes.push(tr(documentData.missing_formulas + " 处缺公式图片", documentData.missing_formulas + " missing formula images"));
        if (documentData.missing_tables) notes.push(tr(documentData.missing_tables + " 处缺表格图片", documentData.missing_tables + " missing table images"));
        actions.append(element("span", "reconstruction-note", notes.join(tr("，", ". "))));
      }
      actions.prepend(full, element("span", "muted", details.join(" · ")));
      if (first) {
        actions.insertBefore(original,full.nextSibling);
        content.classList.add("reader-pdf-mode");
        content.replaceChildren(actions);
        showPages(content,documentUrl.href,documentData,first,controller);
        return;
      }
      const frame = element("iframe", "reader-pdf");
      frame.title = get(row, "Title") || tr("原文 PDF", "Article PDF");
      frame.src = pdf;
      content.classList.add("reader-pdf-mode");
      content.replaceChildren(actions, frame);
    } catch (error) {
      if (controller.signal.aborted) return;
      const retry = element("button", "", tr("重新加载", "Retry"));
      retry.addEventListener("click", () => openReader(row));
      content.replaceChildren(element("h2", "", get(row,"Title")), element("p", "", tr("全文加载失败。", "Full text could not be loaded.")), retry);
    }
  }

  function makeCard(row, highlighted) {
    const card = element("article","article");
    card.append(element("h3","",get(row,"Title") || tr("原记录未提供标题","Title unavailable")));
    const info = element("div","article-info");
    let date = get(row,"__document_publication_date") || get(row,"Publication year");
    if (english && typeof date === "string") {
      const match = /^(\d{4}) 年(?: (\d{1,2}) 月)?(?: (\d{1,2}) 日)?$/.exec(date);
      if (match) date = match.slice(1).filter(Boolean).map(part => part.padStart(2,"0")).join("-");
    }
    info.append(element("span","",String(date || missingLabel)), element("span","",get(row,"Journal") || missingLabel));
    if (readerEnabled) {
      const read = element("button", "text-button read-fulltext", pdfState(row) === "n" ? tr("暂无 PDF", "PDF unavailable")
        : pdfState(row) === "r" ? tr("阅读重建 PDF", "Read reconstructed PDF")
        : pdfState(row) === "p" ? tr("优先获取 PDF", "Fetch PDF") : tr("阅读 PDF", "Read PDF"));
      read.type = "button";
      let hover;
      const hint=()=>{
        clearTimeout(hover);
        if (saveData || !pdfStates || !["y","r"].includes(pdfState(row))) return;
        hover=setTimeout(()=>{
          if (!read.isConnected) return;
          const link=new URL("./api/document/"+get(row,"__row_index__")+"/preview/1",location.href);
          fetch(link,{priority:"low"}).then(r=>r.blob()).catch(()=>{});
        },230);
      };
      read.addEventListener("mouseenter",hint);
      read.addEventListener("focus",hint);
      for (const event of ["blur","mouseleave","click"]) read.addEventListener(event,()=>clearTimeout(hover));
      read.addEventListener("click", () => openReader(row));
      info.append(read);
    }
    const original = safeUrl(get(row,"__document_original_link"));
    const record = safeUrl(get(row,"Publication URL"));
    const destination = original || record;
    if (destination) {
      const link = element("a","",original ? (readerEnabled ? tr("期刊页面","Publisher page") : tr("打开原文","Open original")) : tr("查看文献记录","View document record"));
      link.href = destination.href; link.target = "_blank"; link.rel = "noopener noreferrer"; info.append(link);
    }
    card.append(info);
    const preview = get(row,"abstract_preview");
    const abstract = element("p","abstract collapsed",preview || tr("原记录未提供摘要。","Abstract unavailable."));
    card.append(abstract);
    if (preview) {
      const toggle = element("button","text-button abstract-toggle",tr("展开摘要","Show full abstract"));
      toggle.type = "button"; toggle.setAttribute("aria-expanded","false");
      toggle.addEventListener("click", async () => {
        if (toggle.getAttribute("aria-expanded") === "true") {
          abstract.textContent = preview; abstract.classList.add("collapsed");
          toggle.setAttribute("aria-expanded","false"); toggle.textContent = tr("展开摘要","Show full abstract"); return;
        }
        toggle.disabled = true; toggle.textContent = tr("正在加载…","Loading…");
        try {
          abstract.textContent = await fullAbstract(row) || preview;
          abstract.classList.remove("collapsed"); toggle.setAttribute("aria-expanded","true");
          toggle.textContent = tr("收起摘要","Collapse abstract");
        } catch { toggle.textContent = tr("加载失败，重试","Load failed, retry"); }
        finally { toggle.disabled = false; }
      });
      card.append(toggle);
    }
    const metrics = element("div","metrics");
    const metricFields = new Set([...highlighted,"Combined difficulty","Technical difficulty","Citation impact percentile","Journal Impact Factor"]);
    metricFields.delete("Title");
    for (const field of metricFields) {
      const metric = element("span","metric"+(highlighted.has(field)?" active":""));
      metric.append(document.createTextNode(fieldName(field)),element("strong","",format(field,get(row,field))));
      metrics.append(metric);
    }
    card.append(metrics);
    return card;
  }
  const PAGE_SIZE = 20;
  function render() {
    const filters = state.filters.filter(active);
    const search = state.search.trim().toLocaleLowerCase();
    const selected = rows.filter(row => (!pdfStates || !state.pdfKind || pdfState(row) === state.pdfKind) && (!search || [get(row,"Title"),get(row,"Journal")].some(value => value?.toLocaleLowerCase().includes(search))) && filters.every(filter => matches(row,filter)));
    const direction = state.direction === "asc" ? 1 : -1;
    selected.sort((a,b) => {
      const left = get(a,state.sort), right = get(b,state.sort);
      if (missing(left)) return missing(right) ? 0 : 1;
      if (missing(right)) return -1;
      return direction * compare(state.sort,left,right);
    });
    const totalPages = Math.ceil(selected.length / PAGE_SIZE);
    state.page = Math.min(state.page, Math.max(0,totalPages-1));
    const start = state.page * PAGE_SIZE;
    $("result-count").textContent = tr("符合条件 "+count(selected.length)+" / "+count(rows.length)+" 篇文献",""+count(selected.length)+" of "+count(rows.length)+" articles match") + (selected.length ? tr(" · 显示 "," · Showing ")+count(start+1)+"–"+count(Math.min(start+PAGE_SIZE,selected.length)) : "");
    const descriptions = [...filters.map(describe)];
    if (pdfStates && state.pdfKind) descriptions.unshift(pdfNames[state.pdfKind]);
    if (search) descriptions.unshift(tr("关键词：","Keyword: ")+state.search.trim());
    descriptions.push(tr("排序：","Sort: ")+fieldName(state.sort)+" "+(state.direction === "asc" ? "↑" : "↓"));
    $("active-conditions").replaceChildren(...descriptions.map(value => element("span","condition",value)));
    const highlighted = new Set([...filters.map(filter => filter.field),state.sort]);
    $("articles").replaceChildren(...(selected.length ? selected.slice(start,start+PAGE_SIZE).map(row => makeCard(row,highlighted)) : [element("p","empty",tr("没有符合条件的文献，请调整筛选条件。","No matching articles. Adjust your filters."))]));
    $("pages").hidden = totalPages <= 1;
    $("prev").disabled = state.page === 0;
    $("next").disabled = state.page + 1 >= totalPages;
    $("page-count").textContent = count(state.page+1)+" / "+count(Math.max(1,totalPages));
    saveState();
  }
  $("search").value = state.search;
  populateFields($("sort-field"),true);
  $("sort-field").value = state.sort;
  $("sort-direction").value = state.direction;
  $("search").addEventListener("input", () => {state.search = $("search").value; changed();});
  $("sort-field").addEventListener("change", () => {state.sort = $("sort-field").value; changed();});
  $("sort-direction").addEventListener("change", () => {state.direction = $("sort-direction").value; changed();});
  $("add-filter").addEventListener("click", () => {state.filters.push(newFilter(fields.find(field => !state.filters.some(f => f.field === field.value))?.value || fields[0].value)); buildFilters(); changed();});
  $("reset").addEventListener("click", () => {state = defaultState(); pdfKind.value = ""; $("search").value = ""; $("sort-field").value = state.sort; $("sort-direction").value = state.direction; buildFilters(); render();});
  for (const [id,offset] of [["prev",-1],["next",1]]) $(id).addEventListener("click", () => {state.page+=offset; render(); $("results-title").scrollIntoView({block:"center"});});
  buildFilters();
  render();
  $("loading").hidden = true;
  $("browser").hidden = false;
  refreshPdfs();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshPdfs();
  });
}

start().catch(error => {
  console.error(error);
  $("loading").textContent = tr("文献加载失败。","Failed to load literature. ");
  const retry = element("button","",tr("重新加载","Retry"));
  retry.addEventListener("click", () => location.reload());
  $("loading").append(retry);
});
