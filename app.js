(function () {
  "use strict";

  const STORAGE_KEY = "research-council-cases-v1";

  /* ---------------- storage helpers ---------------- */

  function loadCases() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      console.error("خواندن پرونده‌ها با خطا مواجه شد:", e);
      return [];
    }
  }

  function saveCases(cases) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cases));
      return true;
    } catch (e) {
      console.error("ذخیره پرونده‌ها با خطا مواجه شد:", e);
      return false;
    }
  }

  function upsertCase(caseObj) {
    const cases = loadCases();
    const idx = cases.findIndex((c) => c.id === caseObj.id);
    if (idx >= 0) cases[idx] = caseObj;
    else cases.push(caseObj);
    saveCases(cases);
  }

  function nextCaseId() {
    const cases = loadCases();
    const n = cases.length + 1;
    return "CASE-" + String(n).padStart(3, "0");
  }

  /* ---------------- prompt generation ---------------- */

  function buildPrompts(activeCase, roundIndex) {
    const q = activeCase.question.trim();
    const evidence = activeCase.evidence.trim();
    const isFirstRound = roundIndex === 0;
    const prev = isFirstRound ? null : activeCase.rounds[roundIndex - 1];

    const evidenceLine = evidence
      ? `شاهد تجربی موجود: ${evidence}`
      : "شاهد تجربی خاصی هنوز داده نشده؛ تحلیل را بر مبنای اصول کلی پیش ببر.";

    if (isFirstRound) {
      return {
        elicit:
          `Act as a literature-evidence researcher. I am investigating the following research ` +
          `question in the context of metallic dampers, hysteretic behavior, and machine-learning-based ` +
          `structural response prediction:\n\n"${q}"\n\n${evidenceLine}\n\n` +
          `Find peer-reviewed evidence that directly supports, contradicts, or qualifies this question. ` +
          `List the strongest studies with a one-line summary of what each one actually found, and note ` +
          `where the evidence is thin or mixed.`,
        claude:
          `Act as a highly critical peer reviewer. Here is a research question I am examining:\n\n"${q}"\n\n` +
          `${evidenceLine}\n\nWithout assuming the answer, lay out the strongest argument for the claim, the ` +
          `strongest argument against it, and the most likely confound or alternative explanation I should rule ` +
          `out before accepting it. Be specific to the experimental setup, not generic.`,
        chatgpt:
          `Act as a data-driven research coordinator. Given this question:\n\n"${q}"\n\n${evidenceLine}\n\n` +
          `Reason through what pattern in the data would need to be true for this claim to hold, and propose ` +
          `one concrete check I could run on my own dataset to confirm or rule it out.`,
      };
    }

    const elicitPrev = prev.elicit.response.trim() || "(پاسخی ثبت نشده)";
    const claudePrev = prev.claude.response.trim() || "(پاسخی ثبت نشده)";
    const chatgptPrev = prev.chatgpt.response.trim() || "(پاسخی ثبت نشده)";

    return {
      elicit:
        `We are in round ${roundIndex + 1} of a structured debate on this question:\n\n"${q}"\n\n` +
        `In the previous round, the critical reviewer raised this concern:\n\n"${claudePrev}"\n\n` +
        `Search for additional literature evidence that speaks directly to that concern. If nothing addresses ` +
        `it, say so plainly rather than stretching unrelated studies to fit.`,
      claude:
        `We are in round ${roundIndex + 1} of a structured debate on this question:\n\n"${q}"\n\n` +
        `Literature evidence gathered so far:\n"${elicitPrev}"\n\nData-driven reasoning from the previous round:\n` +
        `"${chatgptPrev}"\n\nAs a critical reviewer, cross-examine both. Where do they actually agree, where do ` +
        `they conflict, and does either one overstate what the evidence supports? Give your current position: ` +
        `agree / disagree / insufficient evidence, with one sentence of justification.`,
      chatgpt:
        `We are in round ${roundIndex + 1} of a structured debate on this question:\n\n"${q}"\n\n` +
        `Literature evidence:\n"${elicitPrev}"\n\nCritical review:\n"${claudePrev}"\n\n${evidenceLine}\n\n` +
        `Reconcile these with the actual experimental numbers. State your current position — agree / disagree / ` +
        `insufficient evidence — and what single additional check would move you from uncertain to confident.`,
    };
  }

  function makeEmptyRound() {
    return {
      elicit: { prompt: "", response: "" },
      claude: { prompt: "", response: "" },
      chatgpt: { prompt: "", response: "" },
    };
  }

  /* ---------------- app state ---------------- */

  let activeCase = null;

  /* ---------------- DOM refs ---------------- */

  const els = {
    caseCount: document.getElementById("case-count"),
    exportBtn: document.getElementById("export-btn"),
    importBtn: document.getElementById("import-btn"),
    importFile: document.getElementById("import-file"),

    tabs: document.querySelectorAll(".tab"),
    viewNew: document.getElementById("view-new"),
    viewArchive: document.getElementById("view-archive"),

    questionPanel: document.getElementById("question-panel"),
    questionInput: document.getElementById("question-input"),
    evidenceInput: document.getElementById("evidence-input"),
    startCaseBtn: document.getElementById("start-case-btn"),

    caseWorkspace: document.getElementById("case-workspace"),
    activeCaseId: document.getElementById("active-case-id"),
    activeCaseQuestion: document.getElementById("active-case-question"),
    roundsContainer: document.getElementById("rounds-container"),
    addRoundBtn: document.getElementById("add-round-btn"),

    verdictRow: document.getElementById("verdict-row"),
    judgeComment: document.getElementById("judge-comment"),
    saveVerdictBtn: document.getElementById("save-verdict-btn"),
    verdictSaved: document.getElementById("verdict-saved"),

    archiveList: document.getElementById("archive-list"),
    roundTemplate: document.getElementById("round-template"),
  };

  /* ---------------- rendering ---------------- */

  function renderRound(round, roundIndex) {
    const node = els.roundTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.round = roundIndex;
    node.querySelector(".round-label").textContent =
      roundIndex === 0 ? "دور ۱ — تحلیل مستقل" : "دور " + (roundIndex + 1) + " — بازبینی متقابل";

    ["elicit", "claude", "chatgpt"].forEach((agent) => {
      const block = node.querySelector(`.agent-block[data-agent="${agent}"]`);
      const promptEl = block.querySelector('[data-role="prompt"]');
      const responseEl = block.querySelector('[data-role="response"]');
      const copyBtn = block.querySelector(".copy-btn");

      promptEl.textContent = round[agent].prompt;
      responseEl.value = round[agent].response;

      responseEl.addEventListener("input", () => {
        round[agent].response = responseEl.value;
        upsertCase(activeCase);
      });

      copyBtn.addEventListener("click", () => {
        navigator.clipboard
          .writeText(round[agent].prompt)
          .then(() => {
            copyBtn.textContent = "کپی شد";
            copyBtn.classList.add("copied");
            setTimeout(() => {
              copyBtn.textContent = "کپی پرامپت";
              copyBtn.classList.remove("copied");
            }, 1400);
          })
          .catch(() => {
            copyBtn.textContent = "کپی نشد";
          });
      });
    });

    return node;
  }

  function renderWorkspace() {
    els.activeCaseId.textContent = activeCase.id;
    els.activeCaseQuestion.textContent = activeCase.question;
    els.roundsContainer.innerHTML = "";
    activeCase.rounds.forEach((round, i) => {
      els.roundsContainer.appendChild(renderRound(round, i));
    });

    els.verdictRow.querySelectorAll(".verdict-btn").forEach((btn) => {
      btn.classList.toggle("selected", btn.dataset.verdict === activeCase.verdict?.type);
    });
    els.judgeComment.value = activeCase.verdict?.comment || "";
    els.verdictSaved.hidden = true;

    els.questionPanel.hidden = true;
    els.caseWorkspace.hidden = false;
  }

  function updateCaseCount() {
    const n = loadCases().length;
    els.caseCount.textContent = n === 0 ? "هنوز پرونده‌ای نیست" : toFarsiDigits(n) + " پرونده ثبت‌شده";
  }

  function toFarsiDigits(input) {
    const fa = "۰۱۲۳۴۵۶۷۸۹";
    return String(input).replace(/[0-9]/g, (d) => fa[d]);
  }

  const verdictLabels = {
    accept: "تأیید شده",
    reject: "رد شده",
    more: "نیاز به شاهد بیشتر",
  };

  function renderArchive() {
    const cases = loadCases().slice().reverse();
    if (cases.length === 0) {
      els.archiveList.innerHTML = '<p class="empty-note">هنوز پرونده‌ای ذخیره نشده. یک پرونده تازه باز کن.</p>';
      return;
    }
    els.archiveList.innerHTML = "";
    cases.forEach((c) => {
      const item = document.createElement("div");
      item.className = "archive-item";

      const statusClass = c.verdict ? c.verdict.type : "open";
      const statusText = c.verdict ? verdictLabels[c.verdict.type] : "باز";

      item.innerHTML = `
        <div class="archive-item-top">
          <span class="case-id">${c.id}</span>
          <span class="archive-status ${statusClass}">${statusText}</span>
        </div>
        <div class="archive-question">${escapeHtml(c.question)}</div>
      `;
      item.addEventListener("click", () => openCase(c));
      els.archiveList.appendChild(item);
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  /* ---------------- case lifecycle ---------------- */

  function startNewCase() {
    const question = els.questionInput.value.trim();
    if (!question) {
      els.questionInput.focus();
      return;
    }
    const evidence = els.evidenceInput.value.trim();

    activeCase = {
      id: nextCaseId(),
      question,
      evidence,
      createdAt: new Date().toISOString(),
      rounds: [],
      verdict: null,
    };

    addRound();
    upsertCase(activeCase);
    renderWorkspace();
    updateCaseCount();
  }

  function addRound() {
    const round = makeEmptyRound();
    const roundIndex = activeCase.rounds.length;
    const prompts = buildPrompts(activeCase, roundIndex);
    round.elicit.prompt = prompts.elicit;
    round.claude.prompt = prompts.claude;
    round.chatgpt.prompt = prompts.chatgpt;
    activeCase.rounds.push(round);
    upsertCase(activeCase);
    if (els.caseWorkspace && !els.caseWorkspace.hidden) {
      els.roundsContainer.appendChild(renderRound(round, roundIndex));
    }
  }

  function openCase(c) {
    activeCase = c;
    switchTab("new");
    renderWorkspace();
  }

  function saveVerdict(type) {
    if (!activeCase) return;
    activeCase.verdict = {
      type,
      comment: els.judgeComment.value.trim(),
      decidedAt: new Date().toISOString(),
    };
    upsertCase(activeCase);
    els.verdictRow.querySelectorAll(".verdict-btn").forEach((btn) => {
      btn.classList.toggle("selected", btn.dataset.verdict === type);
    });
    els.verdictSaved.hidden = false;
    updateCaseCount();
  }

  /* ---------------- tabs ---------------- */

  function switchTab(name) {
    els.tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
    els.viewNew.classList.toggle("active", name === "new");
    els.viewArchive.classList.toggle("active", name === "archive");
    if (name === "archive") renderArchive();
  }

  /* ---------------- export / import ---------------- */

  function exportCases() {
    const cases = loadCases();
    const blob = new Blob([JSON.stringify(cases, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "research-council-backup.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function importCases(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const incoming = JSON.parse(reader.result);
        if (!Array.isArray(incoming)) throw new Error("فرمت فایل درست نیست");
        const existing = loadCases();
        const existingIds = new Set(existing.map((c) => c.id));
        const merged = existing.concat(incoming.filter((c) => !existingIds.has(c.id)));
        saveCases(merged);
        updateCaseCount();
        renderArchive();
        alert("پرونده‌ها بازیابی شدند.");
      } catch (e) {
        alert("این فایل قابل خواندن نیست: " + e.message);
      }
    };
    reader.readAsText(file);
  }

  /* ---------------- event wiring ---------------- */

  els.startCaseBtn.addEventListener("click", startNewCase);
  els.addRoundBtn.addEventListener("click", addRound);

  els.verdictRow.querySelectorAll(".verdict-btn").forEach((btn) => {
    btn.addEventListener("click", () => saveVerdict(btn.dataset.verdict));
  });

  els.tabs.forEach((tab) => {
    tab.addEventListener("click", () => switchTab(tab.dataset.tab));
  });

  els.exportBtn.addEventListener("click", exportCases);
  els.importBtn.addEventListener("click", () => els.importFile.click());
  els.importFile.addEventListener("change", (e) => {
    if (e.target.files[0]) importCases(e.target.files[0]);
    e.target.value = "";
  });

  /* ---------------- init ---------------- */

  updateCaseCount();
})();
