const english = document.documentElement.lang === "en";
const textForLanguage = (zh, en) => english ? en : zh;
const englishFieldNames = {"Journal Impact Factor": "2025 Journal Impact Factor"};
const englishTypes = { DOUBLE: "Number", INTEGER: "Integer", VARCHAR: "Text" };

const hiddenFields = new Set([
  "Title", "Document type", "Journal", "Document ID", "Authors", "Collection",
  "Text preview", "Text source", "Publication URL", "Citation score status", "OpenAlex match review",
]);

const groups = [
  { fields: [["Combined difficulty", "综合难度"]] },
  {
    fields: [["Technical difficulty", "技术难度"]],
    suffix: "技术难度",
    branches: [
      ["Technical difficulty tier", "技术难度档位"],
      ["Base-model difficulty", "基础模型难度"],
      ["Model-loss percentile", "模型损失百分位"],
      ["Rare-term percentile", "低频词比例百分位"],
      ["Tokens-per-word percentile", "每词 token 数百分位"],
      ["Sentence-length percentile", "句子长度百分位"],
      ["Formula-density percentile", "公式密度百分位"],
    ],
  },
  {
    fields: [["Citation impact percentile", "引用影响力百分位"]],
    suffix: "引用影响力",
    branches: [
      ["Corpus PageRank", "语料内 PageRank"],
      ["Citations within snapshot", "语料内被引次数"],
      ["Citation percentile used in combined score", "综合难度采用的引用百分位"],
    ],
  },
  {
    fields: [
      ["Publication year", "发表年份"],
      ["Journal Impact Factor", "2025 年期刊影响因子"],
      ["Publisher", "出版机构"],
      ["Combined difficulty tier", "综合难度档位"],
      ["Scoring topic", "评分主题"],
      ["Corpus source and discipline", "语料来源与学科"],
    ],
  },
];

const fieldTypes = { DOUBLE: "小数", INTEGER: "整数", VARCHAR: "文本" };
const supportedTypes = new Set(["string", "number", "Date"]);
const uniform = { label: textForLanguage("统一颜色", "Uniform color"), separator: true };
let nextId = 0;

export function fieldOptions(columns) {
  const remaining = new Map(
    columns
      .filter(({ name, jsType }) => !hiddenFields.has(name) && supportedTypes.has(jsType))
      .map(({ name, type }) => [name, type]),
  );
  function take([name, displayName], suffix) {
    const type = remaining.get(name);
    if (!type) return [];
    remaining.delete(name);
    const label = english
      ? `${englishFieldNames[name] ?? name} (${englishTypes[type] ?? type})`
      : `${displayName}（${fieldTypes[type] ?? type}）`;
    return [{ value: name, label, suffix, primary: !suffix }];
  }

  const options = groups.flatMap(({ fields, branches = [], suffix }, index) => {
    const items = fields.flatMap((field) => take(field));
    items.push(...branches.flatMap((field) => take(field, english && suffix ? fields[0][0] : suffix)));
    if (index > 0 && items[0]) items[0].separator = true;
    return items;
  });
  for (const name of remaining.keys()) options.push(...take([name, name]));
  return options;
}

export function colorOptions(columns) {
  return [...fieldOptions(columns).filter(({value}) => value !== "Publisher"), uniform];
}

export function mountColorPicker(anchor, onChange, settings = {}) {
  const fieldPicker = settings.label !== undefined;
  const placeholder = settings.placeholder ?? uniform.label;
  const root = document.createElement("div");
  root.className = fieldPicker ? "simol-color-picker simol-field-picker" : "simol-color-picker";
  root.lang = document.documentElement.lang;

  const label = document.createElement("span");
  label.textContent = settings.label ?? textForLanguage("着色依据", "Color by");
  label.className = fieldPicker ? "sr-only" : "simol-color-label";
  label.id = `simol-color-label-${++nextId}`;

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "simol-color-trigger";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");

  const value = document.createElement("span");
  value.className = "simol-color-current";
  value.id = `simol-color-current-${nextId}`;
  trigger.setAttribute("aria-labelledby", `${label.id} ${value.id}`);
  trigger.append(value);

  const menu = document.createElement("div");
  menu.className = "simol-color-menu";
  menu.id = `simol-color-menu-${nextId}`;
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-labelledby", label.id);
  trigger.setAttribute("aria-controls", menu.id);
  root.append(label, trigger, menu);
  anchor.before(root);

  let options = [];
  let buttons = [];
  let selected = -1;

  function positionMenu() {
    if (!menu.matches(":popover-open")) return;
    const rect = trigger.getBoundingClientRect();
    const edge = 8;
    const below = window.innerHeight - rect.bottom - edge;
    const above = rect.top - edge;
    const useAbove = below < 220 && above > below;
    const width = Math.min(Math.max(rect.width, 360), window.innerWidth - edge * 2);
    const maxHeight = Math.min(560, Math.max(0, useAbove ? above : below) - 4);
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${maxHeight}px`;
    menu.style.left = `${Math.max(edge, Math.min(rect.left, window.innerWidth - width - edge))}px`;
    menu.style.top = `${useAbove ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4}px`;
  }

  function openMenu(initialIndex) {
    menu.showPopover();
    positionMenu();
    menu.scrollTop = 0;
    buttons[initialIndex]?.focus();
  }

  function finishSelection(option) {
    menu.hidePopover();
    trigger.focus();
    onChange(option.value);
  }

  function openingIndex() {
    return options[selected]?.value === undefined ? 0 : selected;
  }

  trigger.addEventListener("click", () => {
    if (menu.matches(":popover-open")) {
      menu.hidePopover();
    } else {
      openMenu(openingIndex());
    }
  });

  trigger.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!menu.matches(":popover-open")) {
      openMenu(openingIndex());
    }
  });

  menu.addEventListener("toggle", () => {
    trigger.setAttribute("aria-expanded", String(menu.matches(":popover-open")));
  });

  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      menu.hidePopover();
      trigger.focus();
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    const active = buttons.indexOf(document.activeElement);
    const last = buttons.length - 1;
    const next = {
      ArrowDown: Math.min(last, active + 1),
      ArrowUp: Math.max(0, active - 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  });

  function createOption(option) {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.className = "simol-color-option";
    button.setAttribute("role", "option");
    button.classList.toggle("simol-color-primary", Boolean(option.primary));
    button.classList.toggle("simol-color-branch", Boolean(option.suffix));
    button.classList.toggle("simol-color-separator", Boolean(option.separator));
    button.textContent = option.label;
    if (option.suffix) {
      const suffix = document.createElement("span");
      suffix.className = "simol-color-suffix";
      suffix.textContent = `${english ? " – " : " --"}${option.suffix}`;
      button.append(suffix);
    }
    button.addEventListener("click", () => finishSelection(option));
    return button;
  }

  window.addEventListener("resize", positionMenu);
  return {
    update(nextOptions, nextValue) {
      if (nextOptions !== options) {
        options = nextOptions;
        buttons = options.map(createOption);
        menu.replaceChildren(...buttons);
      }
      selected = options.findIndex((option) => option.value === nextValue);
      value.textContent = options[selected]?.label ?? placeholder;
      buttons.forEach((button, index) => {
        button.setAttribute("aria-selected", String(index === selected));
      });
    },
    destroy() {
      window.removeEventListener("resize", positionMenu);
      root.remove();
    },
  };
}

const sidebarLabels = new Map(Object.entries({
  "linear": "线性",
  "log": "对数",
  "symlog": "对称对数",
  "Create a count plot of a field": "按字段统计文献数量",
  "Create a histogram of a field": "创建字段分布直方图",
  "Create a line chart of two fields": "创建双字段折线图",
  "Create a chart showing the empirical cumulative distribution (eCDF) of a field": "创建字段的经验累积分布图",
  "Create a 2D heatmap of two fields": "创建双字段热力图",
  "Create a box plot": "创建箱线图",
  "Create a bubble chart": "创建气泡图",
  "Create an embedding view": "创建嵌入视图",
  "Create a filter with custom SQL predicates": "创建自定义 SQL 筛选条件",
  "Create a view with markdown content": "创建 Markdown 内容视图",
  "Create a view that displays a given field's content for the last selected point": "显示最近选中文献的字段内容",
  "Create a chart with custom spec": "按自定义配置创建图表",
  "Create a table view with pagination": "创建分页表格",
  "Create a card view with pagination": "创建分页卡片",
  "Field": "字段",
  "Group Field": "分组字段",
  "X Field": "横轴字段",
  "Y Field": "纵轴字段",
  "Color Field": "着色字段",
  "Text Field": "文本字段",
  "Category Field": "类别字段",
  "SQL query for the table (optional)": "表格的 SQL 查询（可选）",
  "SQL query for the card view (optional)": "卡片的 SQL 查询（可选）",
  "HTML template for the cards (optional)": "卡片的 HTML 模板（可选）",
  "Leave empty to show the (filtered) dataset, use $table and $filter to refer to the data table and filter predicate respectively.": "留空时显示筛选后的数据。$table 代表数据表，$filter 代表当前筛选条件。",
  "Embedding": "嵌入视图",
  "SQL Predicates": "SQL 筛选条件",
  "Table": "表格",
  "Cards": "卡片",
  "Chart": "图表",
  "New": "新建图表",
  "Easy": "简单",
  "Medium": "中等",
  "Hard": "困难",
  "(other)": "其他",
  "(null)": "缺失",
  "Single-molecule detection": "单分子检测",
  "Super-resolution imaging": "超分辨成像",
  "Single-particle tracking": "单粒子追踪",
  "Conformational dynamics": "构象动力学",
  "Photophysical characterization": "光物理表征",
  "Assembly and reaction dynamics": "组装反应动力学",
  "Imaging instruments and probes": "成像仪器探针",
  "Computational image analysis": "图像计算分析",
  "Single-particle 3D reconstruction": "单粒子三维重建",
  "Theory, standards, calibration, and resources": "理论标准标定资源",
  "Cellular and molecular mechanisms": "细胞分子机制",
  "Disease, biomarkers, and medical applications": "疾病标志物医学应用",
  "Nanomaterials and quantum photonics": "纳米材料量子光子",
  "Non-optical and multimodal imaging": "非光学多模态成像",
  "Omics, spatial biology, and bioinformatics": "组学空间生物信息",
  "v4": "v4",
  "v5 · Chemistry": "v5 · 化学",
  "v5 · Materials & Nanoscience": "v5 · 材料与纳米科学",
  "v5 · Physics & Complex Systems": "v5 · 物理与复杂系统",
  "v5 · Optics & Photonics": "v5 · 光学与光子学",
  "v5 · Life Sciences & Medicine": "v5 · 生命科学与医学",
  "v5 · Mathematics & Statistics": "v5 · 数学与统计学",
  "v5 · Computer Science & AI": "v5 · 计算机科学与人工智能",
  "v5 · Instrumentation & Engineering": "v5 · 仪器与工程科学"
}));
for (const {fields, branches = []} of groups) {
  for (const [name, label] of [...fields, ...branches]) sidebarLabels.set(name, label);
}

export function sidebarText(text) {
  return english ? englishLabels.get(text) ?? englishFieldNames[text] ?? text : sidebarLabels.get(text) ?? translatedTitles.get(text) ?? text;
}

const uiLabels = new Map(Object.entries({
  "Title": "文献标题",
  "Document type": "文献类型",
  "Journal": "期刊",
  "Document ID": "文献编号",
  "Authors": "作者",
  "Collection": "来源集合",
  "Text preview": "正文预览",
  "Text source": "文本来源",
  "Publication URL": "出版链接",
  "Citation score status": "引用评分状态",
  "OpenAlex match review": "OpenAlex 匹配复核",
  "Literature Map": "文献图谱",
  "Documents": "文献列表",
  "Default": "默认布局",
  "Freeform": "自由布局",
  "Default layout places the embedding and instance views in separate panels, and other charts in a list / grid": "默认布局将图谱和文献列表放在独立面板，其他图表显示在侧栏",
  "Freeform layout allows you to place charts freely": "自由布局可任意摆放图表",
  "Create Tab": "新建标签页",
  "Add": "添加",
  "Add dashboard": "添加仪表板",
  "Add widget to dashboard": "添加仪表板组件",
  "Populate with default charts": "添加默认图表",
  "Undo": "撤销",
  "Redo": "重做",
  "Clear filters": "清除筛选",
  "Show / hide embedding": "显示或隐藏文献图谱",
  "Show / hide table": "显示或隐藏文献列表",
  "Show / hide charts": "显示或隐藏图表",
  "Search": "搜索",
  "Full Text": "全文搜索",
  "Vector": "向量搜索",
  "Select a text column to enable search.": "选择一个文本字段后即可搜索。",
  "Vector search is not supported by the backend.": "当前数据源未启用向量搜索。",
  "Nearest Neighbors": "相似文献",
  "Neighbors of #": "相似文献，文献编号 ",
  "Distance": "向量距离",
  "Data schema and column styles": "字段与显示样式",
  "Schema": "字段设置",
  "Style": "样式",
  "Full": "完整显示",
  "Badge": "标签显示",
  "Hidden": "隐藏",
  "Format": "格式",
  "(default)": "默认",
  "(none)": "无",
  "(null)": "缺失",
  "(other)": "其他",
  "(null / nan / inf)": "缺失或无效",
  "Liquid Template": "Liquid 模板",
  "Image": "图像",
  "Audio": "音频",
  "Link": "链接",
  "Messages": "消息",
  "Import / Export": "导入与导出",
  "Export the current view state": "导出当前视图设置",
  "Copy JSON": "复制 JSON",
  "Copy Base64": "复制 Base64",
  "Copy the current Embedding Atlas state as JSON to clipboard.": "将当前图谱设置以 JSON 格式复制到剪贴板。",
  "Copy the current Embedding Atlas state as base64 to clipboard.": "将当前图谱设置以 Base64 格式复制到剪贴板。",
  "Import a view state": "导入视图设置",
  "Import State": "导入设置",
  "Import the state from the text editor above.": "从上方编辑器导入视图设置。",
  "Export the selected data points": "导出选中的文献",
  "Export the selected points": "导出选中的文献",
  "Export Selection": "导出所选文献",
  "Export application": "导出网页",
  "Export Application": "导出网页",
  "Download a self-contained static web application": "下载独立运行的静态网页",
  "Toggle light / dark mode": "切换浅色或深色主题",
  "Status / Settings": "状态与设置",
  "Versions": "版本",
  "MCP (Model Context Protocol)": "MCP（模型上下文协议）",
  "Connected": "已连接",
  "Connecting...": "正在连接…",
  "Error or server closed connection": "连接出错或服务器已断开",
  "Toggle rectangle selection mode. In normal mode, use shift + drag for rectangle selection.": "切换矩形选区。普通模式下可按住 Shift 拖动来框选。",
  "Toggle lasso selection mode. In normal mode, use shift + meta + drag for lasso selection.": "切换套索选区。普通模式下可按住 Shift 和系统快捷键拖动来套索选择。",
  "Options": "图谱设置",
  "Display Mode": "显示模式",
  "Density": "密度",
  "Points": "散点",
  "Point Size": "点大小",
  "Auto": "自动",
  "Min Dist": "最小距离",
  "Size": "大小",
  "GPU": "图形处理器",
  "WebGPU is unavailable. Falling back to WebGL.": "当前浏览器无法使用 WebGPU，已切换到 WebGL。",
  "WebGPU is unavailable. This view requires a browser with WebGPU support.": "此视图需要浏览器支持 WebGPU。",
  "Use WebGPU if available": "可用时启用 WebGPU",
  "Table view": "表格视图",
  "Card view": "卡片视图",
  "Instances": "文献列表",
  "Table": "表格",
  "Cards": "卡片",
  "Next Page": "下一页",
  "Previous Page": "上一页",
  "Page": "页码",
  "Layout": "布局",
  "Charts": "图表",
  "Chart selection": "图表选择",
  "Chart specification": "图表配置",
  "Selected categories": "选中类别",
  "Selections": "选区",
  "Layers": "图层",
  "Encoding": "编码",
  "Scale": "刻度",
  "Scale type": "刻度类型",
  "Widgets": "控件",
  "Count": "文献数",
  "Current Predicate": "当前筛选条件",
  "SQL Predicate": "SQL 筛选条件",
  "predicate name": "条件名称",
  "Add Predicate": "添加条件",
  "Cancel": "取消",
  "Confirm": "确定",
  "Update": "更新",
  "Edit": "编辑",
  "Remove": "移除",
  "Close": "关闭",
  "Clear": "清除",
  "Reset": "重置",
  "Opacity": "不透明度",
  "Category": "类别",
  "(Occurrences in lists)": "（列表中的出现次数）",
  "Clear Saved View": "清除已保存的视图",
  "A saved view is available in the URL. It will be restored after the data loads.": "链接中含有已保存的视图，数据加载完成后会恢复该视图。",
  "Error initializing Embedding Atlas": "文献图谱初始化失败",
  "An error occured with this chart. Click to retry.": "图表加载失败，点击重试。",
  "An error occurred with this panel. Click to retry.": "面板加载失败，点击重试。",
  "An error occurred:": "发生错误：",
  "Loading...": "正在加载…",
  "Initializing database...": "正在初始化数据库…",
  "Loading data...": "正在加载数据…",
  "Loading embeddings...": "正在加载向量…",
  "Ready": "已就绪",
  "Searching...": "正在搜索…",
  "No matches": "没有匹配结果",
  "Text": "文本",
  "Model": "模型",
  "From Image": "使用图像",
  "From Text": "使用文本",
  "Pre-computed": "预计算",
  "Enter data URL": "输入数据链接",
  "Embedding View (optional)": "图谱视图（可选）",
  "Search and Tooltip (optional)": "搜索和悬浮信息（可选）",
  "UMAP Options": "UMAP 设置",
  "Neighbors": "近邻数",
  "Accepted file types: JSON, CSV, Parquet": "支持 JSON、CSV、Parquet 格式",
  "All data remains confined to the browser and is not transmitted elsewhere.": "数据仅保留在浏览器内。"
}));
const translatedTitles = new Map([
  ["Default layout", "默认布局"],
  ["Literature map", "文献图谱"],
  ["Documents", "文献列表"],
  ["SQL filters", "SQL 筛选条件"],
  ["Document count", "文献数"],
  ["2025 Journal Impact Factor", "2025 年期刊影响因子"],
  ["New chart", "新建图表"],
  ["Similar papers", "相似文献"],
]);
const englishLabels = new Map(
  [...sidebarLabels, ...uiLabels, ...translatedTitles].map(([en, zh]) => [zh, en])
);

export function atlasText(text) {
  return english ? sidebarText(text) : uiLabels.get(text) ?? sidebarText(text);
}

export function atlasType(type) {
  return (english ? englishTypes : fieldTypes)[type] ?? type;
}

export function localizeDashboardState(state) {
  if (!state) return state;
  for (const layout of Object.values(state.layouts ?? {})) {
    if (typeof layout.name === "string") layout.name = sidebarText(layout.name);
  }
  for (const chart of Object.values(state.charts ?? {})) {
    if (typeof chart.title === "string") chart.title = sidebarText(chart.title);
    for (const axis of Object.values(chart.axis ?? {})) {
      if (axis && typeof axis.title === "string") axis.title = sidebarText(axis.title);
    }
  }
  return state;
}



const categoryValues = {
  "Document type": new Map([
    ["Journal article", "期刊论文"], ["Preprint", "预印本"], ["Book chapter", "图书章节"],
    ["Book", "图书"], ["Review", "综述"], ["Book section", "图书小节"], ["Article", "文章"], ["Thesis", "学位论文"],
  ]),
  "Text source": new Map([["Abstract", "摘要"], ["Opening prose", "开篇正文"], ["Title only", "仅标题"]]),
  "Collection": new Map([
    ["papers", "论文集"], ["papers2.0", "论文集 2.0"], ["papers3", "论文集 3"],
    ["Books", "图书集"], ["Books2", "图书集 2"],
  ]),
  "Citation score status": new Map([
    ["Observed", "已计算"], ["Imputed for combined score", "综合分使用填补值"],
    ["Outside scored snapshot", "未纳入本次评分"],
  ]),
  "OpenAlex match review": new Map([["Title mismatch", "标题匹配待复核"]]),
};

const knownSidebarCategories = new Set(["Technical difficulty tier", "Combined difficulty tier", "Scoring topic", "Corpus source and discipline"]);
export function atlasValue(column, value) {
  if (english) return value;
  if (knownSidebarCategories.has(column)) return sidebarText(value);
  return categoryValues[column]?.get(value) ?? value;
}


const corpusDisciplinePalette = new Map([
  [
    "v4",
    "#a6a6a6"
  ],
  [
    "v5 · Chemistry",
    "#e15759"
  ],
  [
    "v5 · Materials & Nanoscience",
    "#f28e2b"
  ],
  [
    "v5 · Physics & Complex Systems",
    "#59a14f"
  ],
  [
    "v5 · Optics & Photonics",
    "#4e79a7"
  ],
  [
    "v5 · Life Sciences & Medicine",
    "#b07aa1"
  ],
  [
    "v5 · Mathematics & Statistics",
    "#edc949"
  ],
  [
    "v5 · Computer Science & AI",
    "#76b7b2"
  ],
  [
    "v5 · Instrumentation & Engineering",
    "#9c755f"
  ]
]);
const corpusDisciplineOrder = [...corpusDisciplinePalette.keys()];

export function atlasCategoryColor(column, value, fallback) {
  return column === "Corpus source and discipline"
    ? corpusDisciplinePalette.get(value) ?? fallback
    : fallback;
}

export function atlasDisciplineOrder(value) {
  return corpusDisciplineOrder.indexOf(value);
}
