export function textOf(value) {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).join("");
  if (!value || typeof value !== "object") return "";
  // Skip reading annotations (Rt); keep base characters inside Ruby.
  if (value.tag === "Rt") return "";
  if (value.tag) return (value.children || []).map(textOf).join("");
  return "";
}

const headingLevels = new Map([
  ["PartTitle", 2], ["ChapterTitle", 3], ["SectionTitle", 4],
  ["SubsectionTitle", 5], ["DivisionTitle", 6]
]);
const inlineTags = new Set(["ParagraphNum", "ItemTitle", "Subitem1Title", "Subitem2Title", "Subitem3Title", "Ruby", "Rt"]);
const structuralTags = new Set(["Part", "Chapter", "Section", "Subsection", "Division"]);

function structureId(path) {
  return path.join("-");
}

function structureSegment(tag, number) {
  const prefixes = { Part: "p", Chapter: "c", Section: "s", Subsection: "ss", Division: "d" };
  return `${prefixes[tag] || tag.toLowerCase()}${String(number).replace(/[^\w-]/g, "")}`;
}

function articleId(number) {
  return `a${String(number).replaceAll("_", "-")}`;
}

function kanjiArticleTitleToArabic(title) {
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const smallUnits = { 十: 10, 百: 100, 千: 1000 };
  const convert = value => {
    let total = 0;
    let section = 0;
    let digit = 0;
    for (const character of value) {
      if (character in digits) digit = digits[character];
      else if (character in smallUnits) {
        section += (digit || 1) * smallUnits[character];
        digit = 0;
      } else if (character === "万") {
        total += (section + digit) * 10000;
        section = 0;
        digit = 0;
      } else if (character === "億") {
        total += (section + digit) * 100000000;
        section = 0;
        digit = 0;
      }
    }
    return String(total + section + digit);
  };
  return title.replace(/[〇零一二三四五六七八九十百千万]+/g, convert);
}

function formatSupplementaryLawNumber(value) {
  const toArabic = number => /^[〇零一二三四五六七八九]+$/.test(number)
    ? [...number].map(character => ({ 〇: "0", 零: "0", 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9" })[character]).join("")
    : kanjiArticleTitleToArabic(number);
  return String(value).replace(
    /^(明治|大正|昭和|平成|令和)([^年]+)年(?:(.+?月.+?日))?([^第]+)第([^号]+)号$/,
    (_, era, year, _date, kind, number) => `${era}${toArabic(year)}年${kind}第${toArabic(number)}号`
  );
}

function findTag(node, tag) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) { const found = findTag(child, tag); if (found) return found; }
    return null;
  }
  if (node.tag === tag) return node;
  return findTag(node.children, tag);
}

function findTags(node, tag, matches = []) {
  if (!node || typeof node !== "object") return matches;
  if (Array.isArray(node)) {
    node.forEach(child => findTags(child, tag, matches));
    return matches;
  }
  if (node.tag === tag) matches.push(node);
  if (node.tag !== "TOC") findTags(node.children, tag, matches);
  return matches;
}

function collectArticleNumbers(node) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(collectArticleNumbers);
  if (node.tag === "Article") return node.attr?.Num == null ? [] : [String(node.attr.Num)];
  if (node.tag === "TOC") return [];
  return collectArticleNumbers(node.children);
}

function formatArticleNumber(number) {
  const [base, ...suffix] = String(number).split("_");
  return `${base}条${suffix.map(part => `の${part}`).join("")}`;
}

function articleNumberBoundary(value, edge) {
  const [start, end] = String(value).split(":");
  return edge === "end" ? end || start : start;
}

function formatArticleNumberRange(numbers) {
  if (!numbers.length) return "";
  const first = articleNumberBoundary(numbers[0], "start");
  const last = articleNumberBoundary(numbers[numbers.length - 1], "end");
  if (first === last) return formatArticleNumber(first);
  const [firstBase, ...firstSuffix] = first.split("_");
  const [lastBase, ...lastSuffix] = last.split("_");
  if (firstBase === lastBase && firstSuffix.length === 1 && lastSuffix.length === 1) {
    return `${firstBase}条の${firstSuffix[0]}–${lastSuffix[0]}`;
  }
  if (!firstSuffix.length && !lastSuffix.length) return `${firstBase}–${lastBase}条`;
  return `${formatArticleNumber(first)}–${formatArticleNumber(last)}`;
}

function hasStructureBelowChapter(node) {
  const children = Array.isArray(node) ? node : node?.children || [];
  return children.some(child => child && typeof child === "object"
    && (["Section", "Subsection", "Division"].includes(child.tag)
      || hasStructureBelowChapter(child)));
}

function renderTocFromStructure(node, parent, path = [], depth = 0, chapterIsLowest = false) {
  const children = Array.isArray(node) ? node : node?.children || [];
  children.forEach(child => {
    if (!child || typeof child !== "object" || child.tag === "TOC") return;
    if (!structuralTags.has(child.tag)) {
      renderTocFromStructure(child, parent, path, depth, chapterIsLowest);
      return;
    }
    const tag = child.tag;
    const titleNode = (child.children || []).find(item => item?.tag === `${tag}Title`);
    if (!titleNode) {
      renderTocFromStructure(child, parent, path, depth, chapterIsLowest);
      return;
    }
    const childPath = [...path, structureSegment(tag, child.attr?.Num ?? "0")];
    const item = document.createElement("li");
    item.className = depth === 0 ? "toc-top-level" : depth === 1 ? "toc-sublevel" : "toc-detail";
    item.classList.add(`toc-${tag.toLowerCase()}`);
    if (tag === "Chapter" && chapterIsLowest) {
      item.classList.add("toc-chapter-leaf");
    }
    const link = document.createElement("a");
    link.className = "toc-link";
    link.href = `#${structureId(childPath)}`;
    const title = textOf(titleNode.children).trim();
    const titleParts = title.match(/^(第[〇零一二三四五六七八九十百千万億0-9０-９]+(?:編|章|節|款|目)(?:の[〇零一二三四五六七八九十百千万億0-9０-９]+)?(?:及び第[〇零一二三四五六七八九十百千万億0-9０-９]+(?:編|章|節|款|目)(?:の[〇零一二三四五六七八九十百千万億0-9０-９]+)?)*)[\s　]+(.+)$/);
    const number = document.createElement("span");
    number.className = "toc-number";
    if (titleParts) {
      number.textContent = titleParts[1];
    } else number.setAttribute("aria-hidden", "true");
    const heading = document.createElement("span");
    heading.className = "toc-heading";
    heading.textContent = titleParts ? titleParts[2] : title;
    link.append(number, heading);
    const articleNumbers = collectArticleNumbers(child);
    if (articleNumbers.length) {
      const rangeLabel = document.createElement("span");
      rangeLabel.className = "article-range";
      rangeLabel.textContent = ["Part", "Chapter"].includes(tag)
        ? formatArticleNumberRange(articleNumbers)
        : formatArticleNumber(articleNumberBoundary(articleNumbers[0], "start"));
      link.append(rangeLabel);
    }
    item.append(link);
    parent.append(item);
    renderTocFromStructure(child, parent, childPath, depth + 1, chapterIsLowest);
  });
}

function appendInline(node, parent, grayParentheticals = false) {
  if (node == null) return;
  if (Array.isArray(node)) { node.forEach(child => appendInline(child, parent, grayParentheticals)); return; }
  if (typeof node === "string" || typeof node === "number") {
    const value = String(node);
    if (!grayParentheticals) {
      parent.append(document.createTextNode(value));
      return;
    }
    const pairs = {
      "（": { close: "）", kind: "parenthetical" },
      "(": { close: ")", kind: "parenthetical" },
      "「": { close: "」", kind: "quotation" },
      "『": { close: "』", kind: "quotation" }
    };
    const stack = [];
    const matching = new Map();
    const characters = [...value];
    characters.forEach((character, index) => {
      if (pairs[character]) {
        stack.push({ index, close: pairs[character].close });
      } else if (stack.length && character === stack[stack.length - 1].close) {
        matching.set(stack.pop().index, index);
      }
    });
    let current = parent;
    const active = [];
    let plainText = "";
    const flush = () => {
      if (!plainText) return;
      current.append(document.createTextNode(plainText));
      plainText = "";
    };
    characters.forEach((character, index) => {
      if (matching.has(index)) {
        flush();
        const kind = pairs[character].kind;
        const wrapper = document.createElement(kind === "quotation" ? "strong" : "span");
        if (kind === "quotation") wrapper.className = "law-quotation";
        else wrapper.className = "law-parenthetical";
        current.append(wrapper);
        active.push({ close: matching.get(index), parent: current });
        current = wrapper;
        plainText = character;
      } else if (active.at(-1)?.close === index) {
        plainText += character;
        flush();
        current = active.pop().parent;
      } else {
        plainText += character;
      }
    });
    flush();
    return;
  }
  if (typeof node !== "object") return;
  if (node.tag === "Ruby" || node.tag === "Rt") {
    const element = document.createElement(node.tag === "Ruby" ? "ruby" : "rt");
    (node.children || []).forEach(child => appendInline(child, element, grayParentheticals));
    parent.append(element);
    return;
  }
  (node.children || []).forEach(child => appendInline(child, parent, grayParentheticals));
}

function isListItem(tag) {
  return ["Item", "Subitem1", "Subitem2", "Subitem3", "Subitem4"].includes(tag);
}

function hasVisibleContent(element) {
  if (element.firstElementChild) return true;
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && node.data.trim()) return true;
  }
  return false;
}

function makeTablesScrollable(root) {
  // Type 1: real tables (<table class="law-table">)
  root.querySelectorAll("table.law-table").forEach(table => {
    if (table.parentElement.closest(".law-table, .law-table-scroll-inner")) return;
    const scroller = document.createElement("div");
    scroller.className = "law-table-scroll";
    const inner = document.createElement("div");
    inner.className = "law-table-scroll-inner";
    table.before(scroller);
    inner.append(table);
    scroller.append(inner);
  });

  // Type 2: column-style lists (.law-list > .law-item > .law-item-columns)
  // Wrap the whole list so every row scrolls together and the columns stay lined up.
  root.querySelectorAll(".law-list").forEach(list => {
    if (!list.querySelector(":scope > .law-item > .law-item-columns")) return;
    if (list.closest(".law-table, .law-columns-scroll-inner")) return;
    const inner = document.createElement("div");
    inner.className = "law-columns-scroll-inner";
    inner.append(...list.childNodes);
    list.append(inner);
    list.classList.add("law-columns-scroll");
  });
}

const DEFERRED_TABLE_MIN_ROWS = 24;
const DEFERRED_ARTICLE_MIN_COUNT = 160;
const INITIAL_ARTICLE_COUNT = 4;

function hasManyArticles(lawText) {
  let remaining = DEFERRED_ARTICLE_MIN_COUNT;
  function count(node) {
    if (Array.isArray(node)) return node.some(count);
    if (!node || typeof node !== "object" || node.tag === "TOC" || node.tag === "TableStruct") return false;
    if (node.tag === "Article") return --remaining === 0;
    return (node.children || []).some(count);
  }
  return count(lawText);
}

function containsNestedAnchor(node) {
  if (Array.isArray(node)) return node.some(containsNestedAnchor);
  if (!node || typeof node !== "object" || node.tag === "TOC") return false;
  return node.tag === "Article" || node.tag === "SupplProvision" || structuralTags.has(node.tag)
    || (node.children || []).some(containsNestedAnchor);
}

function createDeferredContent() {
  const pending = new Map();
  let observer;

  function render(placeholder) {
    const draw = pending.get(placeholder);
    if (!draw) return;
    pending.delete(placeholder);
    observer?.unobserve(placeholder);
    draw();
  }

  function scheduleNext() {
    if (!pending.size) return;
    const next = (deadline) => {
      if (!pending.size) return;
      const end = performance.now() + 8;
      do {
        render(pending.keys().next().value);
      } while (pending.size && performance.now() < end && (!deadline || deadline.timeRemaining() > 2));
      scheduleNext();
    };
    if ("requestIdleCallback" in window) window.requestIdleCallback(next, { timeout: 1000 });
    else window.setTimeout(next, 80);
  }

  return {
    add(placeholder, draw) {
      pending.set(placeholder, draw);
    },
    start() {
      if (!pending.size) return;
      if ("IntersectionObserver" in window) {
        observer = new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (entry.isIntersecting) render(entry.target);
          }
        }, { rootMargin: "300px 0px" });
        for (const placeholder of pending.keys()) observer.observe(placeholder);
      }
      scheduleNext();
    },
    prepareTarget(target) {
      if (!pending.size) return;
      const placeholders = target.querySelectorAll(".law-deferred-placeholder");
      if (!placeholders.length) return;
      for (const placeholder of placeholders) {
        const viewportBottom = target.getBoundingClientRect().top + window.innerHeight;
        if (placeholder.getBoundingClientRect().top >= viewportBottom) break;
        render(placeholder);
      }
    },
    finish() {
      for (const placeholder of pending.keys()) render(placeholder);
      observer?.disconnect();
    },
  };
}

function renderTableOfContents(lawText, lawNumber) {
  const mainProvision = findTag(lawText, "MainProvision");
  const supplementaryProvisions = findTags(lawText, "SupplProvision");
  if (mainProvision || supplementaryProvisions.length) {
    const list = document.createElement("ul");
    list.id = "toc-list";
    if (mainProvision) {
      const chapterIsLowest = !hasStructureBelowChapter(mainProvision);
      renderTocFromStructure(mainProvision, list, [], 0, chapterIsLowest);
    }
    if (supplementaryProvisions.length) {
      const group = document.createElement("li");
      group.className = "toc-top-level toc-part toc-supplementary-heading";
      const link = document.createElement("a");
      link.className = "toc-link";
      link.href = "#sp1";
      const number = document.createElement("span");
      number.className = "toc-number";
      const heading = document.createElement("span");
      heading.className = "toc-heading";
      number.textContent = "附則";
      heading.setAttribute("aria-hidden", "true");
      link.append(number, heading);
      group.append(link);

      const entries = document.createElement("ul");
      entries.className = "toc-supplementary-entries";
      supplementaryProvisions.forEach((provision, index) => {
        const item = document.createElement("li");
        item.className = "toc-sublevel toc-supplementary-provision";
        const entryLink = document.createElement("a");
        entryLink.className = "toc-link";
        entryLink.href = `#sp${index + 1}`;
        const entryNumber = document.createElement("span");
        entryNumber.className = "toc-number";
        entryNumber.textContent = String(index + 1);
        const entryHeading = document.createElement("span");
        entryHeading.className = "toc-heading";
        entryHeading.textContent = formatSupplementaryLawNumber(
          provision.attr?.AmendLawNum || lawNumber
        );
        entryLink.append(entryNumber, entryHeading);
        item.append(entryLink);
        entries.append(item);
      });
      group.append(entries);
      list.append(group);
    }
    const numberWidth = Math.max(1, ...[...list.querySelectorAll(".toc-number")].map(number => Array.from(number.textContent).length));
    list.style.setProperty("--toc-number-width", `${numberWidth}em`);
    if (list.childElementCount) {
      document.querySelector("#toc").append(list);
      document.querySelector("#layout").classList.add("has-toc");
      document.querySelector("#left-rail").hidden = false;
    }
  }
}

export function renderLaw(lawText, lawNumber, content, { deferLargeTables = false, deferArticles = false } = {}) {
  const deferredContent = createDeferredContent();
  const deferArticleBodies = deferArticles && hasManyArticles(lawText);
  let renderedArticleHeadings = 0;
  let buildingInitialContent = true;
  let tableDepth = 0;

  function appendSentenceLines(nodes, parent, depth, structurePath, onCreateLine) {
    let line = null;
    let sentenceText = null;
    let sentenceCount = 0;
    const flush = () => {
      if (!line) return;
      parent.append(line);
      line = null;
      sentenceText = null;
      sentenceCount = 0;
    };
    (nodes || []).forEach(node => {
      if (node?.tag !== "Sentence") {
        flush();
        appendNode(node, parent, depth, structurePath);
        return;
      }
      if (!line) {
        line = document.createElement("p");
        line.className = "law-sentence";
        onCreateLine?.(line);
        sentenceText = document.createElement("span");
        sentenceText.className = "sentence-text";
        line.append(sentenceText);
      }
      if (sentenceCount) {
        const gap = document.createElement("span");
        gap.className = "sentence-gap";
        sentenceText.append(gap);
      }
      appendInline(node, sentenceText, true);
      sentenceCount += 1;
    });
    flush();
  }

  function appendListAware(node, parent, state, depth, structurePath) {
    if (!isListItem(node?.tag)) {
      state.list = null;
      state.tag = null;
      appendNode(node, parent, depth, structurePath);
      return;
    }
    if (!state.list || state.tag !== node.tag) {
      state.list = document.createElement("div");
      state.list.className = "law-list";
      parent.append(state.list);
      state.tag = node.tag;
    }
    appendNode(node, state.list, depth, structurePath);
  }

  function appendChildren(nodes, parent, depth, structurePath) {
    const state = { list: null, tag: null };
    nodes.forEach(node => appendListAware(node, parent, state, depth + 1, structurePath));
  }

  function appendArticleBody(nodes, parent, depth, structurePath) {
    appendChildren(nodes, parent, depth, structurePath);
    const paragraphs = nodes.filter(child => child?.tag === "Paragraph");
    const hasLegacyParagraphNumbers = paragraphs.length > 1
      && paragraphs.some(paragraph => paragraph.attr?.OldNum === "true")
      && paragraphs.every(paragraph => paragraph.attr?.Num
        && !textOf((paragraph.children || []).find(child => child?.tag === "ParagraphNum")?.children).trim());
    if (!hasLegacyParagraphNumbers) return;
    for (const child of parent.children) {
      if (!child.classList.contains("law-paragraph-unmarked")) continue;
      const number = Number(child.dataset.paragraphNumber);
      const line = child.querySelector(".law-sentence");
      if (!line || !Number.isInteger(number) || number < 1) continue;
      line.querySelector(".paragraph-indent")?.remove();
      const marker = document.createElement("span");
      marker.className = "paragraph-number";
      marker.textContent = number <= 20 ? String.fromCodePoint(0x2460 + number - 1) : `(${number})`;
      line.prepend(marker);
    }
  }

  function deferContent(parent, type, draw) {
    const placeholder = document.createElement("div");
    placeholder.className = `law-deferred-placeholder law-${type}-placeholder`;
    parent.append(placeholder);
    deferredContent.add(placeholder, () => {
      const staging = document.createElement("div");
      draw(staging);
      makeTablesScrollable(staging);
      placeholder.replaceWith(...staging.childNodes);
    });
  }

  function appendNode(node, parent, depth = 0, structurePath = []) {
    if (depth > 60 || node == null) return;
    if (Array.isArray(node)) { node.forEach(item => appendNode(item, parent, depth + 1, structurePath)); return; }
    if (typeof node === "string" || typeof node === "number") {
      parent.append(document.createTextNode(String(node)));
      return;
    }
    if (typeof node !== "object") return;

    const tag = node.tag || "";
    const children = node.children || [];
    if (tag === "TOC") return;
    if (buildingInitialContent && deferLargeTables && tableDepth === 0 && tag === "Table"
      && parent.classList?.contains("law-table-frame") && children.length >= DEFERRED_TABLE_MIN_ROWS
      && !children.some(containsNestedAnchor)) {
      deferContent(parent, "table", staging => appendNode(node, staging, depth, structurePath));
      return;
    }
    const titleNode = structuralTags.has(tag) && children.find(child => child?.tag === `${tag}Title`);
    const nodePath = titleNode
      ? [...structurePath, structureSegment(tag, node.attr?.Num ?? "0")]
      : structurePath;
    if (tag === "Paragraph") {
      const paragraph = document.createElement("div");
      paragraph.className = "law-paragraph";
      if (node.attr?.Num) paragraph.dataset.paragraphNumber = node.attr.Num;
      const paragraphNum = children.find(child => child?.tag === "ParagraphNum");
      const hasNumber = paragraphNum && textOf(paragraphNum.children).trim();
      if (!hasNumber) paragraph.classList.add("law-paragraph-unmarked");
      let numberAdded = false;
      const listState = { list: null, tag: null };
      children.forEach(child => {
        if (!child || child.tag === "ParagraphNum") { listState.list = null; listState.tag = null; return; }
        if (child.tag === "ParagraphSentence") {
          listState.list = null;
          listState.tag = null;
          appendSentenceLines(child.children, paragraph, depth + 1, nodePath, line => {
            if (numberAdded) return;
            if (hasNumber) {
              const number = document.createElement("span");
              number.className = "paragraph-number";
              number.textContent = node.attr?.Num || textOf(paragraphNum.children).trim();
              line.append(number);
            } else {
              const indent = document.createElement("span");
              indent.className = "paragraph-indent";
              line.append(indent);
            }
            numberAdded = true;
          });
        } else appendListAware(child, paragraph, listState, depth + 1, nodePath);
      });
      if (paragraph.childNodes.length) parent.append(paragraph);
      return;
    }
    if (isListItem(tag)) {
      const item = document.createElement("div");
      item.className = `law-item ${tag.toLowerCase()}`;
      const title = children.find(child => child?.tag === `${tag}Title`);
      if (title) {
        const label = document.createElement("span");
        label.className = "item-number";
        label.textContent = textOf(title.children).trim();
        item.append(label);
      }
      const listState = { list: null, tag: null };
      children.filter(child => child !== title).forEach(child => {
        if (child?.tag === `${tag}Sentence`) {
          listState.list = null;
          listState.tag = null;
          const columns = (child.children || []).filter(sentence => sentence?.tag === "Column");
          if (columns.length) {
            const columnGroup = document.createElement("div");
            columnGroup.className = "law-item-columns";
            columns.forEach((column, index) => {
              const columnContent = document.createElement("div");
              columnContent.className = "law-item-column";
              appendSentenceLines(column.children, columnContent, depth + 1, nodePath);
              if (index === 0) {
                const itemNumber = item.querySelector(":scope > .item-number");
                if (itemNumber) {
                  const numberedColumn = document.createElement("div");
                  numberedColumn.className = "law-item-column-numbered";
                  const columnBody = document.createElement("div");
                  columnBody.className = "law-item-column-numbered-content";
                  columnBody.append(...columnContent.childNodes);
                  numberedColumn.append(itemNumber, columnBody);
                  columnContent.append(numberedColumn);
                }
              }
              columnGroup.append(columnContent);
            });
            item.append(columnGroup);
          } else {
            appendSentenceLines(child.children, item, depth + 1, nodePath);
          }
        } else appendListAware(child, item, listState, depth + 1, nodePath);
      });
      if (item.childNodes.length) parent.append(item);
      return;
    }
    const level = headingLevels.get(tag) || null;
    const tableElements = {
      Table: "table", TableHeaderRow: "tr", TableHeaderColumn: "th",
      TableRow: "tr", TableColumn: "td"
    };
    const element = level
      ? document.createElement(`h${Math.min(level, 6)}`)
      : inlineTags.has(tag)
        ? document.createElement("span")
        : tableElements[tag]
          ? document.createElement(tableElements[tag])
          : ["Sentence", "Column", "FigureStruct"].includes(tag)
            ? document.createElement("p")
            : document.createElement("section");

    if (tag === "Table") {
      tableDepth += 1;
      element.classList.add("law-table");
      const headerRows = children.filter(child => child?.tag === "TableHeaderRow");
      const rows = children.filter(child => child?.tag === "TableRow");
      if (headerRows.length) {
        const thead = document.createElement("thead");
        headerRows.forEach(row => appendNode(row, thead, depth + 1, nodePath));
        element.append(thead);
      }
      const tbody = document.createElement("tbody");
      rows.forEach(row => appendNode(row, tbody, depth + 1, nodePath));
      if (tbody.childNodes.length) element.append(tbody);
      const columnCount = Math.max(0, ...[...tbody.rows].map(row => row.cells.length));
      if (columnCount === 2) {
        element.classList.add("law-table-two-column");
        const colgroup = document.createElement("colgroup");
        for (let index = 0; index < 2; index += 1) {
          colgroup.append(document.createElement("col"));
        }
        element.insertBefore(colgroup, element.firstChild);
      }
      const isSubitemText = text => /^[ァ-ヶ][　\s]/u.test(text.trimStart());
      const isSubitemRow = row => isSubitemText(row.cells[0]?.textContent || "");
      const tableRows = [...tbody.rows];
      let group = [];
      const frameSubitemGroup = () => {
        if (!group.length) return;
        group.forEach((row, index) => {
          row.classList.add("law-table-subitem-row");
          const firstCell = row.cells[0];
          firstCell.classList.add("law-table-subitem-cell");
          if (index === 0) firstCell.classList.add("law-table-subitem-first");
          if (index === group.length - 1) firstCell.classList.add("law-table-subitem-last");
        });
        group = [];
      };
      tableRows.forEach(row => {
        if (isSubitemRow(row)) group.push(row);
        else frameSubitemGroup();
      });
      frameSubitemGroup();
      for (const cell of element.querySelectorAll("td, th")) {
        if (cell.parentElement.classList.contains("law-table-subitem-row")) continue;
        let subitemParagraphs = [];
        const frameSubitemParagraphs = () => {
          if (!subitemParagraphs.length) return;
          const frame = document.createElement("div");
          frame.className = "law-table-subitem-list";
          cell.insertBefore(frame, subitemParagraphs[0]);
          subitemParagraphs.forEach(paragraph => frame.append(paragraph));
          subitemParagraphs = [];
        };
        [...cell.children].forEach(child => {
          if (child.matches("p.law-sentence") && isSubitemText(child.textContent)) subitemParagraphs.push(child);
          else frameSubitemParagraphs();
        });
        frameSubitemParagraphs();
      }
      tableDepth -= 1;
    } else if (["TableHeaderRow", "TableRow"].includes(tag)) {
      children.forEach(child => appendNode(child, element, depth + 1, nodePath));
    } else if (["TableHeaderColumn", "TableColumn"].includes(tag)) {
      const borderStyle = { solid: "solid", dotted: "dotted", double: "double", none: "none" };
      for (const [attribute, side] of [["BorderTop", "top"], ["BorderRight", "right"], ["BorderBottom", "bottom"], ["BorderLeft", "left"]]) {
        const style = borderStyle[node.attr?.[attribute] || "solid"];
        if (style !== "solid") element.classList.add(`law-table-border-${side}-${style}`);
      }
      if (node.attr?.rowspan) element.rowSpan = Number(node.attr.rowspan);
      if (node.attr?.colspan) element.colSpan = Number(node.attr.colspan);
      if (["left", "center", "right", "justify"].includes(node.attr?.Align)) element.classList.add(`law-table-align-${node.attr.Align}`);
      appendChildren(children, element, depth, nodePath);
    } else if (tag === "Sentence") {
      element.classList.add("law-sentence");
      appendInline(node, element, true);
    } else if (level) {
      // Structure headings: show base text only (no furigana).
      element.textContent = textOf(children);
    }

    if (titleNode) {
      element.id = structureId(nodePath);
      element.classList.add("law-structure");
      element.classList.add(`law-structure-${tag.toLowerCase()}`);
    }
    if (tag === "TableStruct") element.classList.add("law-table-frame");
    if (tag === "MainProvision") element.classList.add("law-main-provision");
    if (tag === "SupplProvision") {
      element.classList.add("law-supplementary-provision");
      const labelNode = children.find(child => child?.tag === "SupplProvisionLabel");
      const titleNode = children.find(child => child?.tag === "SupplProvisionTitle");
      const heading = document.createElement("div");
      heading.className = "law-supplementary-heading";
      const headingLabel = document.createElement("span");
      headingLabel.className = "law-supplementary-heading-label";
      headingLabel.textContent = labelNode
        ? textOf(labelNode.children).trim().replace(/[\s　]+/g, "")
        : "附則";
      if (titleNode) {
        const title = document.createElement("span");
        title.className = "law-supplementary-heading-title";
        title.textContent = textOf(titleNode.children);
        headingLabel.append(" ", title);
      }
      const supplementaryLawNumber = node.attr?.AmendLawNum || lawNumber;
      heading.append(headingLabel);
      if (supplementaryLawNumber) {
        const number = document.createElement("span");
        number.className = "law-supplementary-law-number";
        number.textContent = supplementaryLawNumber;
        heading.append(number);
      }
      element.append(heading);
    }

    if (tag === "LawTitle") return;
    if (tag === "Article") {
      element.classList.add("law-article");
      const articleTitle = children.find(child => child?.tag === "ArticleTitle");
      if (node.attr?.Num) element.id = articleId(node.attr.Num);
      if (node.attr?.Num) {
        renderedArticleHeadings += 1;
        const articleHeading = document.createElement("p");
        articleHeading.className = "article-heading";
        const articleNumber = document.createElement("strong");
        articleNumber.dataset.articleNumber = node.attr.Num;
        const [base, ...suffix] = String(node.attr.Num).split("_");
        const caption = children.find(child => child?.tag === "ArticleCaption");
        articleNumber.textContent = node.attr.Num.includes(":") && articleTitle
          ? kanjiArticleTitleToArabic(textOf(articleTitle))
          : `第${base}条${suffix.map(number => `の${number}`).join("")}`;
        articleHeading.append(articleNumber);
        if (caption) {
          articleHeading.append(document.createTextNode(" "));
          const captionText = document.createElement("strong");
          captionText.className = "article-caption";
          appendInline(caption, captionText);
          articleHeading.append(captionText);
        }
        element.append(articleHeading);
      }
      const body = children.filter(child => child !== articleTitle && child?.tag !== "ArticleCaption");
      if (deferArticleBodies && buildingInitialContent && tableDepth === 0 && element.id
        && renderedArticleHeadings > INITIAL_ARTICLE_COUNT && body.length
        && parent.matches?.(".law-main-provision, .law-structure, .law-supplementary-provision")
        && !body.some(containsNestedAnchor)) {
        deferContent(element, "article", staging => appendArticleBody(body, staging, depth, nodePath));
      } else {
        appendArticleBody(body, element, depth, nodePath);
      }
    } else if (!level && !["Table", "TableHeaderRow", "TableRow", "TableHeaderColumn", "TableColumn", "Sentence"].includes(tag)) {
      appendChildren(tag === "SupplProvision"
        ? children.filter(child => !["SupplProvisionLabel", "SupplProvisionTitle"].includes(child?.tag))
        : children, element, depth, nodePath);
    }

    if (hasVisibleContent(element)) {
      const previous = parent.lastElementChild;
      let previousContent = previous;
      while (previousContent && !previousContent.classList.contains("law-article") && previousContent.lastElementChild) {
        previousContent = previousContent.lastElementChild;
      }
      if ((tag === "Article" || titleNode) && previousContent?.classList.contains("law-article")) {
        const separator = document.createElement("hr");
        separator.className = "article-separator";
        parent.append(separator);
      }
      parent.append(element);
    }
  }

  renderTableOfContents(lawText, lawNumber);
  appendNode(lawText, content);
  buildingInitialContent = false;
  makeTablesScrollable(content);
  content.querySelectorAll(".law-supplementary-provision").forEach((provision, index) => {
    provision.id = `sp${index + 1}`;
    provision.querySelectorAll(".law-article[id]").forEach(article => {
      if (article.closest(".law-supplementary-provision") === provision) {
        article.id = `${provision.id}-${article.id}`;
      }
    });
  });
  return deferredContent;
}
