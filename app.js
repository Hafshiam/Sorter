(() => {
  "use strict";

  const AVATAR_GRADIENTS = [
    ["#4f46e5", "#06b6d4"],
    ["#db2777", "#f59e0b"],
    ["#059669", "#14b8a6"],
    ["#7c3aed", "#ec4899"],
    ["#2563eb", "#38bdf8"],
    ["#d97706", "#ef4444"],
    ["#0d9488", "#84cc16"],
    ["#9333ea", "#6366f1"],
  ];

  const SP_ALIAS_MAP = {
    fugue: "tingyun",
    sparxie: "sparkle",
    evernight: "march 7th",
  };

  const state = {
    defaultCharacters: [],
    activeCharacters: [],
    excludedSpCharacters: [],
    excludeSp: false,
    sort: null,
    results: [],
  };

  const preloadedUrls = new Set();
  const supportsHover = window.matchMedia("(hover: hover) and (pointer: fine)");

  // DOM references
  const views = {
    setup: document.getElementById("setup-view"),
    sort: document.getElementById("sort-view"),
    results: document.getElementById("results-view"),
  };

  const els = {
    sourceBadge: document.getElementById("source-badge"),
    rosterTitle: document.getElementById("roster-title"),
    rosterSummary: document.getElementById("roster-summary"),
    imageMatchCount: document.getElementById("image-match-count"),
    rosterPreview: document.getElementById("roster-preview"),
    btnReload: document.getElementById("btn-reload"),
    btnStart: document.getElementById("btn-start"),
    btnExcludeSp: document.getElementById("btn-exclude-sp"),
    spDetectedCount: document.getElementById("sp-detected-count"),
    spExcludedList: document.getElementById("sp-excluded-list"),

    matchupCounter: document.getElementById("matchup-counter"),
    progressPercent: document.getElementById("progress-percent"),
    progressBar: document.getElementById("progress-bar"),
    progressFill: document.getElementById("progress-fill"),
    cardLeft: document.getElementById("card-left"),
    cardRight: document.getElementById("card-right"),
    portraitLeft: document.getElementById("portrait-left"),
    portraitRight: document.getElementById("portrait-right"),
    nameLeft: document.getElementById("name-left"),
    nameRight: document.getElementById("name-right"),
    tiedLeft: document.getElementById("tied-left"),
    tiedRight: document.getElementById("tied-right"),
    btnTie: document.getElementById("btn-tie"),
    btnUndo: document.getElementById("btn-undo"),
    btnRestartSort: document.getElementById("btn-restart-sort"),

    resultsSummary: document.getElementById("results-summary"),
    podium: document.getElementById("podium"),
    rankedPanel: document.getElementById("ranked-panel"),
    rankedList: document.getElementById("ranked-list"),
    btnCopy: document.getElementById("btn-copy"),
    btnRestartResults: document.getElementById("btn-restart-results"),
    btnBackSetup: document.getElementById("btn-back-setup"),

    eidolonPreview: document.getElementById("eidolon-preview"),
    eidolonPreviewImg: document.getElementById("eidolon-preview-img"),
    toast: document.getElementById("toast"),
  };

  let toastTimer = null;

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2600);
  }

  function showView(name) {
    document.body.dataset.view = name;
    if (name !== "sort") {
      hideEidolonPreview();
    }
    for (const [key, section] of Object.entries(views)) {
      section.hidden = key !== name;
    }
  }

  function getInitials(name) {
    const words = name
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return "?";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  function getGradientForName(name) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    const [c1, c2] = AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
    return `linear-gradient(135deg, ${c1}, ${c2})`;
  }

  function createPortraitElement(character, compact = false, useShard = true) {
    const wrapper = document.createElement("div");

    const renderInitials = () => {
      wrapper.className = compact ? "mini-avatar" : "initials-placeholder";
      wrapper.style.background = getGradientForName(character.name);
      wrapper.innerHTML = "";
      wrapper.textContent = getInitials(character.name);
    };

    if (character.imageUrl) {
      wrapper.className = compact ? "mini-avatar" : "portrait-media";
      wrapper.style.background = "transparent";
      const img = document.createElement("img");
      img.src = character.imageUrl;
      img.alt = character.name;
      img.loading = "lazy";
      img.decoding = "async";
      if (!compact && useShard && character.imageUrl.includes("/Eidolon/")) {
        img.classList.add("eidolon-shard");
      }
      img.addEventListener("error", renderInitials, { once: true });
      wrapper.appendChild(img);
    } else {
      renderInitials();
    }

    return wrapper;
  }

  function stripSpDecorators(name) {
    return name
      .replace(/\s*•.*$/u, "")
      .replace(/\s*\([^)]*\)\s*$/u, "")
      .replace(/\s+LV\.\d+$/iu, "")
      .trim()
      .toLowerCase();
  }

  function partitionSpCharacters(characters) {
    const baseSet = new Set(characters.map((c) => stripSpDecorators(c.name)));

    const getCanonicalKey = (name) => {
      const stripped = stripSpDecorators(name);
      if (SP_ALIAS_MAP[stripped]) {
        return { key: SP_ALIAS_MAP[stripped], isSecondaryForm: true };
      }
      const words = stripped.split(/\s+/);
      if (words.length >= 2) {
        const withoutFirst = words.slice(1).join(" ");
        if (baseSet.has(withoutFirst)) {
          return { key: withoutFirst, isSecondaryForm: true };
        }
      }
      const isDecorated = stripped !== name.trim().toLowerCase();
      return { key: stripped, isSecondaryForm: isDecorated };
    };

    // Prefer keeping the base (non-secondary) form for each canonical key.
    const primaryIndexByKey = new Map();
    characters.forEach((char, idx) => {
      const { key, isSecondaryForm } = getCanonicalKey(char.name);
      if (!primaryIndexByKey.has(key)) {
        primaryIndexByKey.set(key, { idx, isSecondaryForm });
      } else {
        const existing = primaryIndexByKey.get(key);
        if (existing.isSecondaryForm && !isSecondaryForm) {
          primaryIndexByKey.set(key, { idx, isSecondaryForm });
        }
      }
    });

    const kept = [];
    const excluded = [];
    characters.forEach((char, idx) => {
      const { key } = getCanonicalKey(char.name);
      const winner = primaryIndexByKey.get(key);
      if (winner && winner.idx === idx) {
        kept.push(char);
      } else {
        excluded.push(char);
      }
    });

    return { kept, excluded };
  }

  function applyActiveFilter() {
    const { kept, excluded } = partitionSpCharacters(state.defaultCharacters);
    state.excludedSpCharacters = excluded;
    state.activeCharacters = state.excludeSp ? kept : state.defaultCharacters;
  }

  async function fetchDefaultCharacters() {
    document.body.dataset.game = "starrail";
    try {
      const res = await fetch("/api/characters", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.defaultCharacters = data.characters || [];
      applyActiveFilter();
      renderSetup();
    } catch (err) {
      els.rosterSummary.textContent = "Could not load characters from server.";
      showToast("Failed to load characters/starrail.txt");
    }
  }

  function renderSetup() {
    const chars = state.activeCharacters;
    const matchedImages = chars.filter((c) => Boolean(c.imageUrl)).length;
    const fileLabel = "STARRAIL.TXT";

    els.sourceBadge.textContent = state.excludeSp
      ? `${fileLabel} · SP Excluded`
      : fileLabel;

    els.btnExcludeSp.setAttribute("aria-pressed", String(state.excludeSp));
    els.btnExcludeSp.textContent = state.excludeSp ? "On" : "Off";

    els.spDetectedCount.textContent = String(state.excludedSpCharacters.length);
    els.spExcludedList.innerHTML = "";
    if (state.excludedSpCharacters.length === 0) {
      const empty = document.createElement("span");
      empty.className = "muted";
      empty.textContent = "No SP or duplicate variants detected.";
      els.spExcludedList.appendChild(empty);
    } else {
      for (const char of state.excludedSpCharacters) {
        const chip = document.createElement("span");
        chip.className = `sp-chip${state.excludeSp ? " is-active" : ""}`;
        chip.textContent = char.name;
        els.spExcludedList.appendChild(chip);
      }
    }

    if (chars.length === 0) {
      els.rosterTitle.textContent = "No Characters Found";
      els.rosterSummary.textContent = "Add at least 2 character names to characters.txt.";
      els.btnStart.disabled = true;
    } else if (chars.length === 1) {
      els.rosterTitle.textContent = "1 Character Loaded";
      els.rosterSummary.textContent = "Add at least 1 more character to begin sorting.";
      els.btnStart.disabled = true;
    } else {
      els.rosterTitle.textContent = `${chars.length} Characters Ready`;
      els.rosterSummary.textContent =
        "Names will be shuffled before sorting so line order never biases ties.";
      els.btnStart.disabled = false;
    }

    els.imageMatchCount.textContent = `${matchedImages}/${chars.length} images matched`;

    els.rosterPreview.innerHTML = "";
    for (const char of chars) {
      const chip = document.createElement("div");
      chip.className = "roster-chip";
      chip.appendChild(createPortraitElement(char, true));

      const nameEl = document.createElement("span");
      nameEl.className = "roster-chip-name";
      nameEl.textContent = char.name;
      nameEl.title = char.name;
      chip.appendChild(nameEl);

      els.rosterPreview.appendChild(chip);
    }
  }

  // --- Pairwise Merge-Sort State Machine ---

  function shuffleArray(items) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function computeTotalWork(count) {
    let sizes = Array.from({ length: count }, () => 1);
    let total = 0;
    while (sizes.length > 1) {
      const next = [];
      for (let i = 0; i < sizes.length; i += 2) {
        if (i + 1 < sizes.length) {
          const mergedSize = sizes[i] + sizes[i + 1];
          total += mergedSize;
          next.push(mergedSize);
        } else {
          next.push(sizes[i]);
        }
      }
      sizes = next;
    }
    return total;
  }

  function countCharsInGroups(groups, startIndex = 0) {
    let total = 0;
    for (let i = startIndex; i < groups.length; i++) {
      total += groups[i].length;
    }
    return total;
  }

  function cloneSortSnapshot(s) {
    return {
      currentPassRuns: s.currentPassRuns.map((run) => run.map((g) => g.slice())),
      nextPassRuns: s.nextPassRuns.map((run) => run.map((g) => g.slice())),
      activeMerge: s.activeMerge
        ? {
          left: s.activeMerge.left.map((g) => g.slice()),
          right: s.activeMerge.right.map((g) => g.slice()),
          leftIdx: s.activeMerge.leftIdx,
          rightIdx: s.activeMerge.rightIdx,
          merged: s.activeMerge.merged.map((g) => g.slice()),
        }
        : null,
      matchupsDone: s.matchupsDone,
      workDone: s.workDone,
      totalWork: s.totalWork,
    };
  }

  function advanceSortState(s) {
    while (true) {
      if (!s.activeMerge) {
        if (s.currentPassRuns.length >= 2) {
          const left = s.currentPassRuns.shift();
          const right = s.currentPassRuns.shift();
          s.activeMerge = {
            left,
            right,
            leftIdx: 0,
            rightIdx: 0,
            merged: [],
          };
        } else if (s.currentPassRuns.length === 1) {
          s.nextPassRuns.push(s.currentPassRuns.shift());
        } else {
          if (s.nextPassRuns.length <= 1) {
            return s.nextPassRuns[0] || [];
          }
          s.currentPassRuns = s.nextPassRuns;
          s.nextPassRuns = [];
        }
      }

      const m = s.activeMerge;
      if (m) {
        if (m.leftIdx >= m.left.length) {
          s.workDone += countCharsInGroups(m.right, m.rightIdx);
          for (let i = m.rightIdx; i < m.right.length; i++) {
            m.merged.push(m.right[i]);
          }
          s.nextPassRuns.push(m.merged);
          s.activeMerge = null;
          continue;
        }
        if (m.rightIdx >= m.right.length) {
          s.workDone += countCharsInGroups(m.left, m.leftIdx);
          for (let i = m.leftIdx; i < m.left.length; i++) {
            m.merged.push(m.left[i]);
          }
          s.nextPassRuns.push(m.merged);
          s.activeMerge = null;
          continue;
        }
        // Need user comparison between m.left[m.leftIdx] and m.right[m.rightIdx]
        return null;
      }
    }
  }

  function startSorting() {
    if (state.activeCharacters.length < 2) {
      showToast("Need at least 2 characters to sort.");
      return;
    }

    const shuffled = shuffleArray(state.activeCharacters);
    state.sort = {
      currentPassRuns: shuffled.map((char) => [[char]]),
      nextPassRuns: [],
      activeMerge: null,
      matchupsDone: 0,
      workDone: 0,
      totalWork: computeTotalWork(shuffled.length),
      history: [],
    };

    const doneGroups = advanceSortState(state.sort);
    if (doneGroups) {
      finishSorting(doneGroups);
      return;
    }

    showView("sort");
    renderMatchup();
  }

  function chooseSide(choice) {
    const s = state.sort;
    if (!s || !s.activeMerge) return;

    s.history.push(cloneSortSnapshot(s));
    const m = s.activeMerge;

    if (choice === "left") {
      const group = m.left[m.leftIdx++];
      m.merged.push(group);
      s.workDone += group.length;
    } else if (choice === "right") {
      const group = m.right[m.rightIdx++];
      m.merged.push(group);
      s.workDone += group.length;
    } else if (choice === "tie") {
      const leftGroup = m.left[m.leftIdx++];
      const rightGroup = m.right[m.rightIdx++];
      m.merged.push([...leftGroup, ...rightGroup]);
      s.workDone += leftGroup.length + rightGroup.length;
    }

    s.matchupsDone += 1;

    const doneGroups = advanceSortState(s);
    if (doneGroups) {
      finishSorting(doneGroups);
    } else {
      renderMatchup();
    }
  }

  function undoLastChoice() {
    const s = state.sort;
    if (!s || s.history.length === 0) return;

    const prev = s.history.pop();
    s.currentPassRuns = prev.currentPassRuns;
    s.nextPassRuns = prev.nextPassRuns;
    s.activeMerge = prev.activeMerge;
    s.matchupsDone = prev.matchupsDone;
    s.workDone = prev.workDone;
    s.totalWork = prev.totalWork;

    renderMatchup();
  }

  function createFallbackImg(url, onError) {
    const img = document.createElement("img");
    img.decoding = "async";
    img.src = url;
    img.addEventListener("error", () => onError(img), { once: true });
    return img;
  }

  function preloadUrl(url) {
    if (!url || preloadedUrls.has(url)) return;
    preloadedUrls.add(url);
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  }

  function preloadCharacterMatchupAssets(character) {
    if (!character) return;
    preloadUrl(character.lightconeUrl);
    const eidolons = character.eidolons;
    if (eidolons) {
      preloadUrl(eidolons.e6);
      preloadUrl(eidolons.e3);
      preloadUrl(eidolons.e4);
    }
  }

  function preloadUpcomingMatchups(sortState) {
    if (!sortState || !sortState.activeMerge) return;
    const m = sortState.activeMerge;
    const upcoming = [];

    for (let i = 1; i <= 2; i++) {
      if (m.leftIdx + i < m.left.length && m.left[m.leftIdx + i][0]) {
        upcoming.push(m.left[m.leftIdx + i][0]);
      }
      if (m.rightIdx + i < m.right.length && m.right[m.rightIdx + i][0]) {
        upcoming.push(m.right[m.rightIdx + i][0]);
      }
    }

    if (sortState.currentPassRuns.length >= 2) {
      const nextLeft = sortState.currentPassRuns[0];
      const nextRight = sortState.currentPassRuns[1];
      if (nextLeft && nextLeft[0] && nextLeft[0][0]) upcoming.push(nextLeft[0][0]);
      if (nextRight && nextRight[0] && nextRight[0][0]) upcoming.push(nextRight[0][0]);
    }

    for (const char of upcoming) {
      preloadCharacterMatchupAssets(char);
    }
  }

  function showEidolonPreview(shardImg) {
    if (!supportsHover.matches || !els.eidolonPreview || !els.eidolonPreviewImg) {
      return;
    }
    const src = shardImg.currentSrc || shardImg.src;
    if (!src || !shardImg.complete || shardImg.naturalWidth === 0) {
      return;
    }

    els.eidolonPreviewImg.src = src;

    const rect = shardImg.getBoundingClientRect();
    const previewSize = Math.min(
      Math.max(Math.min(window.innerWidth, window.innerHeight) * 0.34, 220),
      340
    );
    const half = previewSize / 2;
    const margin = 12;

    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const left =
      window.innerWidth < previewSize + margin * 2
        ? window.innerWidth / 2
        : Math.min(Math.max(centerX, half + margin), window.innerWidth - half - margin);
    const top =
      window.innerHeight < previewSize + margin * 2
        ? window.innerHeight / 2
        : Math.min(Math.max(centerY, half + margin), window.innerHeight - half - margin);

    els.eidolonPreview.style.left = `${left}px`;
    els.eidolonPreview.style.top = `${top}px`;
    els.eidolonPreview.classList.add("is-visible");
  }

  function hideEidolonPreview() {
    if (!els.eidolonPreview) return;
    els.eidolonPreview.classList.remove("is-visible");
  }

  function createStarRailMatchupStage(character) {
    const stage = document.createElement("div");
    stage.className = "hsr-matchup-stage";

    const lcStage = document.createElement("div");
    lcStage.className = "lc-stage";

    const renderLcFallback = () => {
      lcStage.innerHTML = "";
      const fallback = document.createElement("div");
      fallback.className = "lc-fallback";
      fallback.style.background = getGradientForName(character.name);
      fallback.textContent = getInitials(character.name);
      lcStage.appendChild(fallback);
    };

    if (character.lightconeUrl) {
      const lcImg = createFallbackImg(character.lightconeUrl, renderLcFallback);
      lcImg.className = "lc-artwork";
      lcImg.alt = `${character.name} Light Cone`;
      lcStage.appendChild(lcImg);
    } else {
      renderLcFallback();
    }
    stage.appendChild(lcStage);

    const eidolons = character.eidolons || {};
    for (const key of ["e6", "e3", "e4"]) {
      const shardUrl = eidolons[key];
      if (!shardUrl) continue;
      const shardImg = createFallbackImg(shardUrl, (el) => {
        hideEidolonPreview();
        el.remove();
      });
      shardImg.className = `eidolon-shard shard-${key}`;
      shardImg.alt = "";
      shardImg.setAttribute("aria-hidden", "true");
      shardImg.addEventListener("mouseenter", () => showEidolonPreview(shardImg));
      shardImg.addEventListener("mouseleave", hideEidolonPreview);
      shardImg.addEventListener("click", (e) => {
        if (!supportsHover.matches) return;
        e.preventDefault();
        e.stopPropagation();
      });
      stage.appendChild(shardImg);
    }

    return stage;
  }

  function renderFighterCard(group, portraitEl, nameEl, tiedEl) {
    const lead = group[0];
    portraitEl.innerHTML = "";
    portraitEl.appendChild(createStarRailMatchupStage(lead));
    nameEl.textContent = lead.name;

    if (group.length > 1) {
      const others = group.slice(1).map((c) => c.name).join(", ");
      tiedEl.textContent = `Tied with ${others}`;
      tiedEl.hidden = false;
    } else {
      tiedEl.textContent = "";
      tiedEl.hidden = true;
    }
  }

  function renderMatchup() {
    hideEidolonPreview();
    const s = state.sort;
    if (!s || !s.activeMerge) return;

    const pct = s.totalWork > 0 ? Math.min(99, Math.round((s.workDone / s.totalWork) * 100)) : 0;
    els.matchupCounter.textContent = `Matchup #${s.matchupsDone + 1}`;
    els.progressPercent.textContent = `${pct}%`;
    els.progressFill.style.width = `${pct}%`;
    els.progressBar.setAttribute("aria-valuenow", String(pct));
    els.btnUndo.disabled = s.history.length === 0;

    const leftGroup = s.activeMerge.left[s.activeMerge.leftIdx];
    const rightGroup = s.activeMerge.right[s.activeMerge.rightIdx];

    renderFighterCard(leftGroup, els.portraitLeft, els.nameLeft, els.tiedLeft);
    renderFighterCard(rightGroup, els.portraitRight, els.nameRight, els.tiedRight);
    preloadUpcomingMatchups(s);
  }

  // --- Results ---

  function buildRankedEntries(groups) {
    const entries = [];
    let rank = 1;
    for (const group of groups) {
      for (const char of group) {
        entries.push({ rank, character: char });
      }
      rank += group.length;
    }
    return entries;
  }

  function finishSorting(groups) {
    const matchups = state.sort ? state.sort.matchupsDone : 0;
    state.results = buildRankedEntries(groups);
    state.sort = null;

    els.resultsSummary.textContent = `Sorted ${state.results.length} characters in ${matchups} matchup${matchups === 1 ? "" : "s"}.`;
    renderResults();
    showView("results");
  }

  function renderResults() {
    els.podium.innerHTML = "";
    els.rankedList.innerHTML = "";

    const top3 = state.results.slice(0, 3);
    const rest = state.results.slice(3);

    top3.forEach((entry, idx) => {
      const slotClass = `rank-${idx + 1}`;
      const card = document.createElement("div");
      card.className = `podium-card ${slotClass}`;

      const badge = document.createElement("div");
      badge.className = "podium-rank";
      badge.textContent = `#${entry.rank}`;
      card.appendChild(badge);

      const avatarWrap = document.createElement("div");
      avatarWrap.className = "podium-avatar";
      avatarWrap.appendChild(createPortraitElement(entry.character, false));
      card.appendChild(avatarWrap);

      const nameEl = document.createElement("div");
      nameEl.className = "podium-name";
      nameEl.textContent = entry.character.name;
      card.appendChild(nameEl);

      els.podium.appendChild(card);
    });

    if (rest.length > 0) {
      els.rankedPanel.hidden = false;
      for (const entry of rest) {
        const li = document.createElement("li");
        li.className = "ranked-row";

        const num = document.createElement("span");
        num.className = "ranked-num";
        num.textContent = `#${entry.rank}`;
        li.appendChild(num);

        const avatarWrap = document.createElement("div");
        avatarWrap.className = "ranked-avatar";
        avatarWrap.appendChild(createPortraitElement(entry.character, false, false));
        li.appendChild(avatarWrap);

        const name = document.createElement("span");
        name.className = "ranked-row-name";
        name.textContent = entry.character.name;
        li.appendChild(name);

        els.rankedList.appendChild(li);
      }
    } else {
      els.rankedPanel.hidden = true;
    }
  }

  async function copyTextRanking() {
    if (state.results.length === 0) return;
    const text = state.results
      .map((entry) => `${entry.rank}. ${entry.character.name}`)
      .join("\n");

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      showToast("Ranking copied to clipboard!");
    } catch {
      showToast("Could not copy automatically.");
    }
  }

  // --- Event Listeners ---

  els.btnReload.addEventListener("click", () => {
    fetchDefaultCharacters().then(() => showToast("Reloaded characters/starrail.txt"));
  });

  els.btnStart.addEventListener("click", startSorting);

  els.btnExcludeSp.addEventListener("click", () => {
    state.excludeSp = !state.excludeSp;
    applyActiveFilter();
    renderSetup();
    showToast(
      state.excludeSp
        ? `Excluded ${state.excludedSpCharacters.length} SP / duplicate characters`
        : "Included all characters"
    );
  });

  els.cardLeft.addEventListener("click", () => chooseSide("left"));
  els.cardRight.addEventListener("click", () => chooseSide("right"));
  els.btnTie.addEventListener("click", () => chooseSide("tie"));
  els.btnUndo.addEventListener("click", undoLastChoice);
  els.btnRestartSort.addEventListener("click", startSorting);

  els.btnCopy.addEventListener("click", copyTextRanking);
  els.btnRestartResults.addEventListener("click", startSorting);
  els.btnBackSetup.addEventListener("click", () => showView("setup"));

  window.addEventListener("blur", hideEidolonPreview);
  window.addEventListener("resize", hideEidolonPreview);

  document.addEventListener("keydown", (e) => {
    if (views.sort.hidden) return;
    if (e.target && (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT")) {
      return;
    }

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      chooseSide("left");
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      chooseSide("right");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      chooseSide("tie");
    } else if (e.key === "z" || e.key === "Z") {
      e.preventDefault();
      undoLastChoice();
    }
  });

  // Boot
  showView("setup");
  fetchDefaultCharacters();
})();