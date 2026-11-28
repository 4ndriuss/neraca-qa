// Neraca QA — Frontend Client (ES Module, zero external dependencies, XSS-safe DOM rendering)

const CONTOH_PERTANYAAN = [
  "Laba bersih BCA yang diatribusikan kepada pemilik entitas induk tahun 2024 naik berapa persen dibanding 2023?",
  "Berapa ROE Bank Rakyat Indonesia tahun 2024?",
  "Di antara BCA, BRI, Mandiri, dan BSI, bank mana yang laba bersih milik entitas induknya terbesar pada 2024?",
  "Berapa laba kotor Telkom Indonesia tahun 2024?",
  "Berapa pendapatan Alamtri Resources (ADRO) tahun 2023 menurut laporan keuangan 2024, yang sudah disajikan kembali?",
  "Mana yang laba bersihnya lebih besar pada 2024, Alamtri Resources (ADRO) atau Bukit Asam (PTBA)?",
];

const VIEW_META = {
  chat: {
    title: "Tanya Agen Laporan Keuangan",
    sub: "LLM memilih alat & menyusun kalimat; seluruh angka dihitung kode Python (Decimal).",
    action: "Chat Baru",
  },
  kalkulator: {
    title: "Kalkulator & Rasio Keuangan",
    sub: "Akses langsung ke neraca.alat di atas neraca.db (tanpa API LLM · 100% deterministik).",
    action: "Buka API /docs",
  },
  bandingkan: {
    title: "Bandingkan Emiten & Evaluasi",
    sub: "Peringkat lintas emiten dengan pengaman mata uang serta metrik kualitas pipeline.",
    action: "Buka API /docs",
  },
};

const state = {
  meta: null,
  activeView: "chat",
  busyChat: false,
};

// DOM helper: creates elements cleanly with textContent (no innerHTML with untrusted data)
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function setChildren(container, ...nodes) {
  container.replaceChildren(...nodes.flat().filter((n) => n !== null && n !== undefined && n !== false));
}

function formatSumber(sumber) {
  if (!sumber) return "-";
  const teks = sumber.teks || "-";
  return sumber.label ? `${teks} · Label: "${sumber.label}"` : teks;
}

async function fetchJson(url, options = {}) {
  const resp = await fetch(url, options);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.detail || `Permintaan gagal (HTTP ${resp.status})`);
  }
  return data;
}

// ============================================================================
// Sidebar Navigation & Mobile Drawer
// ============================================================================
const sidebar = document.getElementById("sidebar");
const backdrop = document.getElementById("sidebar-backdrop");
const openSidebarBtn = document.getElementById("open-sidebar");
const closeSidebarBtn = document.getElementById("close-sidebar");

function setSidebarOpen(open) {
  sidebar.classList.toggle("is-open", open);
  backdrop.hidden = !open;
  openSidebarBtn.setAttribute("aria-expanded", String(open));
}

openSidebarBtn.addEventListener("click", () => setSidebarOpen(true));
closeSidebarBtn.addEventListener("click", () => setSidebarOpen(false));
backdrop.addEventListener("click", () => setSidebarOpen(false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && sidebar.classList.contains("is-open")) {
    setSidebarOpen(false);
    openSidebarBtn.focus();
  }
});

function switchView(view) {
  state.activeView = view;
  const info = VIEW_META[view];
  document.getElementById("page-title").textContent = info.title;
  document.getElementById("page-subtitle").textContent = info.sub;
  document.getElementById("header-action-btn").textContent = info.action;

  for (const btn of document.querySelectorAll(".nav-item")) {
    if (btn.dataset.view === view) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  for (const sec of document.querySelectorAll(".view-section")) {
    sec.hidden = sec.id !== `view-${view}`;
  }
  setSidebarOpen(false);
}

for (const btn of document.querySelectorAll(".nav-item")) {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
}

document.getElementById("header-action-btn").addEventListener("click", () => {
  if (state.activeView === "chat") {
    resetChat();
  } else {
    window.open("/docs", "_blank", "noopener,noreferrer");
  }
});

// ============================================================================
// Calculator Tabs (modern-web-guidance: focusgroup + hidden=until-found + beforematch)
// ============================================================================
const tablist = document.querySelector('.tablist-scroll[role="tablist"]');
const calcTabs = [...tablist.querySelectorAll('[role="tab"]')];
const calcPanels = [...document.querySelectorAll(".calc-panel")];

function selectCalcTab(selectedTab, moveFocus = false) {
  const targetId = selectedTab.dataset.panel;
  for (const tab of calcTabs) {
    const active = tab === selectedTab;
    tab.setAttribute("aria-selected", String(active));
    tab.toggleAttribute("focusgroupstart", active);
    tab.tabIndex = active ? 0 : -1;
  }
  for (const panel of calcPanels) {
    if (panel.id === targetId) {
      panel.removeAttribute("hidden");
    } else {
      panel.setAttribute("hidden", "until-found");
    }
  }
  selectedTab.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (moveFocus) selectedTab.focus();
}

for (const tab of calcTabs) {
  tab.addEventListener("click", () => selectCalcTab(tab));
  tab.addEventListener("keydown", (e) => {
    const idx = calcTabs.indexOf(tab);
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % calcTabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + calcTabs.length) % calcTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = calcTabs.length - 1;
    if (next !== -1) {
      e.preventDefault();
      selectCalcTab(calcTabs[next], true);
    }
  });
}

// Synchronize active tab when browser find-in-page matches hidden="until-found" content
document.querySelector(".calc-tabs").addEventListener("beforematch", (e) => {
  const panel = e.target.closest(".calc-panel");
  if (!panel) return;
  const tab = calcTabs.find((t) => t.dataset.panel === panel.id);
  if (tab) selectCalcTab(tab);
});

// ============================================================================
// Chat Agen AI
// ============================================================================
const chatFeed = document.getElementById("chat-feed");
const chatEmpty = document.getElementById("chat-empty");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatSubmit = document.getElementById("chat-submit");

function populateStarters() {
  const grid = document.getElementById("starter-grid");
  const chips = document.getElementById("quick-chips");
  for (const q of CONTOH_PERTANYAAN) {
    grid.append(
      el("button", { type: "button", class: "starter-btn", onclick: () => kirimPertanyaan(q) }, q)
    );
  }
  const shortChips = [
    ["Laba BBCA 2024 vs 2023?", CONTOH_PERTANYAAN[0]],
    ["ROE BBRI 2024?", CONTOH_PERTANYAAN[1]],
    ["Bank laba terbesar 2024?", CONTOH_PERTANYAAN[2]],
    ["Laba kotor TLKM 2024?", CONTOH_PERTANYAAN[3]],
    ["Restatement ADRO 2023?", CONTOH_PERTANYAAN[4]],
  ];
  for (const [label, full] of shortChips) {
    chips.append(
      el("button", { type: "button", class: "chip-btn", onclick: () => kirimPertanyaan(full) }, label)
    );
  }
}

function resetChat() {
  for (const child of [...chatFeed.children]) {
    if (child !== chatEmpty) child.remove();
  }
  chatEmpty.hidden = false;
  chatInput.focus();
}

function renderSkeleton() {
  return el(
    "article",
    { class: "skeleton-card", "aria-label": "Memproses jawaban" },
    el("div", { class: "skel-line w-40" }),
    el("div", { class: "skel-line w-85" }),
    el("div", { class: "skel-line w-65" })
  );
}

function renderAssistantMessage(data) {
  const tipe = data.jawaban?.tipe || "angka";
  const nilai = data.jawaban?.nilai;
  const isRefusal = tipe === "tidak_tersedia";
  const cardClass = `msg-assistant${isRefusal ? " is-refusal" : ""}`;

  const badges = [
    el("span", { class: "msg-brand", text: "Neraca QA" }),
    el("span", {
      class: `${isRefusal ? "badge-warning" : "badge-neutral"} mono`,
      text: nilai !== undefined && nilai !== null ? `tipe: ${tipe} · ${nilai}` : `tipe: ${tipe}`,
    }),
  ];

  const calls = (data.jejak || []).filter((j) => j.alat !== "jawab_akhir");
  const isError = tipe === "galat";
  let statusBadge;
  if (isRefusal) {
    statusBadge = el("span", { class: "badge-warning", text: "Penolakan Terverifikasi" });
  } else if (isError) {
    statusBadge = el("span", { class: "badge-danger", text: "Jawaban Tidak Lengkap" });
  } else if (calls.length > 0) {
    statusBadge = el("span", { class: "badge-verified", text: "Terverifikasi Alat Decimal" });
  } else {
    statusBadge = el("span", { class: "badge-warning", text: "Tanpa Pemanggilan Alat" });
  }

  let traceNode = null;
  if (calls.length) {
    const items = calls.map((j, idx) => {
      const args = Object.entries(j.argumen || {})
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join(", ");
      return el(
        "li",
        { class: "trace-row" },
        el("span", { class: "trace-call", text: `${idx + 1}. ${j.alat}(${args})` }),
        el("span", { class: "trace-res", text: j.ringkasan || "ok" })
      );
    });
    const summaryText =
      `Jejak pemanggilan alat (${calls.length} panggilan · ${data.langkah} langkah · ` +
      `${(data.token_masuk + data.token_keluar).toLocaleString("id-ID")} token · ${data.durasi_detik} dtk)`;
    traceNode = el(
      "details",
      { class: "trace-details" },
      el("summary", { text: summaryText }),
      el("ul", { class: "trace-list" }, items)
    );
  }

  return el(
    "article",
    { class: cardClass },
    el("div", { class: "msg-head" }, el("div", { class: "msg-head-left" }, badges), statusBadge),
    el("p", { class: "msg-body", text: data.teks || "(Tanpa teks jawaban)" }),
    traceNode
  );
}

async function kirimPertanyaan(teks) {
  const bersih = teks.trim();
  if (!bersih || state.busyChat) return;

  state.busyChat = true;
  chatSubmit.disabled = true;
  chatEmpty.hidden = true;
  chatInput.value = "";

  chatFeed.append(el("div", { class: "msg-user-row" }, el("div", { class: "msg-user", text: bersih })));
  const skel = renderSkeleton();
  chatFeed.append(skel);
  skel.scrollIntoView({ behavior: "smooth", block: "end" });

  try {
    const model = document.getElementById("groq-model").value;
    const apiKey = document.getElementById("groq-key-input").value.trim() || null;
    const data = await fetchJson("/api/tanya", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pertanyaan: bersih, model, api_key: apiKey }),
    });
    const card = renderAssistantMessage(data);
    skel.replaceWith(card);
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    const errCard = el(
      "article",
      { class: "msg-assistant is-error" },
      el(
        "div",
        { class: "msg-head" },
        el("span", { class: "msg-brand", text: "Gagal memanggil agen Groq" }),
        el("span", { class: "badge-danger", text: "Galat API" })
      ),
      el("p", {
        class: "msg-body",
        text: `${err.message}\n\nPastikan GROQ_API_KEY valid. Sementara itu, tab Kalkulator & Rasio tetap bekerja penuh tanpa API.`,
      })
    );
    skel.replaceWith(errCard);
  } finally {
    state.busyChat = false;
    chatSubmit.disabled = false;
    chatInput.focus();
  }
}

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  kirimPertanyaan(chatInput.value);
});

chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    kirimPertanyaan(chatInput.value);
  }
});

// ============================================================================
// Kalkulator Renderers (Rasio, Ambil Angka, Pertumbuhan, Cari Baris PDF)
// ============================================================================
function renderNotice(title, body) {
  return el("div", { class: "notice-box" }, el("strong", { text: title }), el("p", { text: body }));
}

function renderRestatementIfAny(obj, prefix = "") {
  if (!obj?.disajikan_kembali) return null;
  const dk = obj.disajikan_kembali;
  const nama = prefix ? `${prefix} (${obj.nama_pos})` : obj.nama_pos;
  return renderNotice(
    `Penyajian Kembali Terdeteksi — Laporan ${dk.tahun_laporan}`,
    `${nama} disajikan kembali menjadi ${dk.nilai_teks} (${dk.nilai}) pada ${formatSumber(dk.sumber)}.`
  );
}

async function jalankanRasio() {
  const out = document.getElementById("out-rasio");
  out.replaceChildren(renderSkeleton());
  const params = new URLSearchParams({
    emiten: document.getElementById("rs-emiten").value,
    nama: document.getElementById("rs-nama").value,
    tahun: document.getElementById("rs-tahun").value,
  });
  const tl = document.getElementById("rs-tl").value;
  if (tl) params.set("tahun_laporan", tl);

  try {
    const res = await fetchJson(`/api/rasio?${params}`);
    if (!res.tersedia) {
      out.replaceChildren(renderNotice("Data tidak tersedia", res.alasan || "Rasio tidak dapat dihitung."));
      return;
    }
    const hero = el(
      "section",
      { class: "hero-result" },
      el(
        "div",
        { class: "hero-main" },
        el("h2", { class: "hero-title", text: `${res.nama_rasio} · ${res.emiten} · ${res.tahun}` }),
        el("div", { class: "hero-figure", text: res.nilai_teks }),
        el("span", { class: "formula-pill", text: `Rumus: ${res.definisi}` })
      ),
      el(
        "div",
        { class: "hero-side" },
        el("span", { class: "badge-verified", text: `Verifikasi: ${res.pembilang.status_verifikasi}` }),
        el("span", { class: "citation-line", text: "Aritmetika Python Decimal · Pembulatan 2 desimal" })
      )
    );

    const makeComp = (role, item) =>
      el(
        "article",
        { class: "breakdown-card" },
        el(
          "div",
          { class: "breakdown-top" },
          el("span", { class: "badge-neutral", text: role }),
          el("span", { class: "badge-verified", text: item.status_verifikasi })
        ),
        el("strong", { text: item.nama_pos }),
        el("div", { class: "breakdown-val", text: item.nilai_teks }),
        el("div", { class: "breakdown-full", text: `Nilai penuh: ${item.nilai} ${item.mata_uang}` }),
        el("div", { class: "citation-line", text: `Sumber: ${formatSumber(item.sumber)}` })
      );

    setChildren(
      out,
      hero,
      el("div", { class: "split-two" }, makeComp("Pembilang", res.pembilang), makeComp("Penyebut", res.penyebut)),
      renderRestatementIfAny(res.pembilang, "Pembilang"),
      renderRestatementIfAny(res.penyebut, "Penyebut")
    );
  } catch (err) {
    out.replaceChildren(renderNotice("Galat", err.message));
  }
}

async function jalankanAngka() {
  const out = document.getElementById("out-angka");
  out.replaceChildren(renderSkeleton());
  const params = new URLSearchParams({
    emiten: document.getElementById("aa-emiten").value,
    pos: document.getElementById("aa-pos").value,
    tahun: document.getElementById("aa-tahun").value,
  });
  const tl = document.getElementById("aa-tl").value;
  if (tl) params.set("tahun_laporan", tl);

  try {
    const res = await fetchJson(`/api/angka?${params}`);
    if (!res.tersedia) {
      out.replaceChildren(renderNotice("Data tidak tersedia", res.alasan || "Angka tidak ditemukan."));
      return;
    }
    const hero = el(
      "section",
      { class: "hero-result" },
      el(
        "div",
        { class: "hero-main" },
        el("h2", { class: "hero-title", text: `${res.nama_pos} · ${res.emiten} · ${res.tahun}` }),
        el("div", { class: "hero-figure", text: res.nilai_teks }),
        el("span", { class: "formula-pill", text: `Nilai penuh: ${res.nilai} ${res.mata_uang}` })
      ),
      el(
        "div",
        { class: "hero-side" },
        el("span", { class: "badge-verified", text: `Status: ${res.status_verifikasi}` }),
        el("span", { class: "citation-line", text: `Sumber: ${formatSumber(res.sumber)}` })
      )
    );
    setChildren(
      out,
      hero,
      res.peringatan ? renderNotice("Peringatan verifikasi", res.peringatan) : null,
      renderRestatementIfAny(res)
    );
  } catch (err) {
    out.replaceChildren(renderNotice("Galat", err.message));
  }
}

async function jalankanPertumbuhan() {
  const out = document.getElementById("out-pertumbuhan");
  out.replaceChildren(renderSkeleton());
  const params = new URLSearchParams({
    emiten: document.getElementById("pt-emiten").value,
    pos: document.getElementById("pt-pos").value,
    tahun_awal: document.getElementById("pt-awal").value,
    tahun_akhir: document.getElementById("pt-akhir").value,
  });

  try {
    const res = await fetchJson(`/api/pertumbuhan?${params}`);
    if (!res.tersedia) {
      out.replaceChildren(renderNotice("Data tidak tersedia", res.alasan || "Pertumbuhan tidak dapat dihitung."));
      return;
    }
    const persenVal = res.persen ? Number(res.persen) : null;
    const persenClass = persenVal === null ? "" : persenVal >= 0 ? " positive" : " negative";
    const row = el(
      "div",
      { class: "split-three" },
      el(
        "article",
        { class: "breakdown-card" },
        el("span", { class: "field-label", text: `${res.nama_pos} (${res.awal.tahun})` }),
        el("div", { class: "breakdown-val", text: res.awal.nilai_teks }),
        el("div", { class: "citation-line", text: formatSumber(res.awal.sumber) })
      ),
      el(
        "article",
        { class: "breakdown-card" },
        el("span", { class: "field-label", text: `${res.nama_pos} (${res.akhir.tahun})` }),
        el("div", { class: "breakdown-val", text: res.akhir.nilai_teks }),
        el("div", { class: "citation-line", text: formatSumber(res.akhir.sumber) })
      ),
      el(
        "article",
        { class: "breakdown-card" },
        el("span", { class: "field-label", text: "Perubahan" }),
        el("div", { class: `breakdown-val${persenClass}`, text: res.persen_teks || res.selisih_teks }),
        el("div", { class: "citation-line", text: `Selisih: ${res.selisih_teks} · ${res.dasar_sebanding ? "Dasar sebanding" : "Lintas laporan"}` })
      )
    );
    setChildren(
      out,
      row,
      res.catatan ? renderNotice("Catatan perhitungan", res.catatan) : null,
      res.catatan_dasar ? renderNotice("Catatan dasar perbandingan", res.catatan_dasar) : null
    );
  } catch (err) {
    out.replaceChildren(renderNotice("Galat", err.message));
  }
}

async function jalankanCari() {
  const out = document.getElementById("out-cari");
  const kata = document.getElementById("cb-kata").value.trim();
  if (!kata) return;
  out.replaceChildren(renderSkeleton());
  const params = new URLSearchParams({
    emiten: document.getElementById("cb-emiten").value,
    kata,
    batas: "25",
  });
  const tahun = document.getElementById("cb-tahun").value;
  if (tahun) params.set("tahun", tahun);

  try {
    const res = await fetchJson(`/api/cari?${params}`);
    if (!res.baris.length) {
      out.replaceChildren(renderNotice("Tidak ada baris cocok", `Tidak ditemukan label PDF yang memuat "${kata}".`));
      return;
    }
    const tbody = el("tbody");
    for (const b of res.baris) {
      tbody.append(
        el(
          "tr",
          {},
          el("th", { scope: "row", text: b.label || "(subtotal)" }),
          el("td", { text: b.laporan || "-" }),
          el("td", { class: "mono", text: String(b.tahun) }),
          el("td", { class: "mono", text: b.nilai_teks }),
          el("td", { text: b.sumber })
        )
      );
    }
    const captionId = "cari-table-caption";
    const box = el(
      "div",
      { class: "surface-box table-section" },
      el(
        "div",
        { class: "table-head-row" },
        el("h3", { id: captionId, class: "card-title", text: `Hasil Pencarian "${kata}" (${res.jumlah} baris)` }),
        el("span", { class: "badge-neutral", text: res.emiten })
      ),
      el(
        "div",
        { tabindex: "0", role: "region", "aria-labelledby": captionId, class: "table-wrapper" },
        el(
          "table",
          { class: "data-table search-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { scope: "col", text: "Label PDF" }),
              el("th", { scope: "col", text: "Laporan" }),
              el("th", { scope: "col", text: "Tahun" }),
              el("th", { scope: "col", text: "Nilai" }),
              el("th", { scope: "col", text: "Sumber" })
            )
          ),
          tbody
        )
      )
    );
    out.replaceChildren(box);
  } catch (err) {
    out.replaceChildren(renderNotice("Galat", err.message));
  }
}

// ============================================================================
// View 3: Bandingkan Emiten
// ============================================================================
async function jalankanBandingkan() {
  const out = document.getElementById("out-bandingkan");
  const dipilih = [...document.querySelectorAll('#bd-tickers input[type="checkbox"]:checked')].map((c) => c.value);
  if (dipilih.length < 2) {
    out.replaceChildren(renderNotice("Pilih minimal 2 emiten", "Centang minimal dua kode saham di atas untuk dibandingkan."));
    return;
  }
  out.replaceChildren(renderSkeleton());
  const params = new URLSearchParams({
    emiten: dipilih.join(","),
    ukuran: document.getElementById("bd-ukuran").value,
    tahun: document.getElementById("bd-tahun").value,
  });

  try {
    const res = await fetchJson(`/api/bandingkan?${params}`);
    if (!res.tersedia) {
      out.replaceChildren(renderNotice("Perbandingan ditolak", res.alasan || "Data tidak dapat dibandingkan."));
      return;
    }

    const maxAbs = Math.max(...res.peringkat.map((p) => Math.abs(Number(p.nilai))), 1);
    const chartList = el("div", { class: "chart-list" });
    const tbody = el("tbody");

    res.peringkat.forEach((p, idx) => {
      const pct = Math.max(4, Math.round((Math.abs(Number(p.nilai)) / maxAbs) * 100));
      const barFill = el("div", { class: "chart-fill" });
      barFill.style.width = `${pct}%`;
      chartList.append(
        el(
          "div",
          { class: "chart-row" },
          el(
            "div",
            { class: "chart-row-head" },
            el("span", { text: `#${idx + 1}  ${p.emiten}` }),
            el("span", { class: "chart-row-val", text: p.nilai_teks })
          ),
          el("div", { class: "chart-track" }, barFill)
        )
      );
      tbody.append(
        el(
          "tr",
          {},
          el("th", { scope: "row", text: `#${idx + 1}` }),
          el("td", { class: "mono", text: p.emiten }),
          el("td", { class: "mono", text: p.nilai_teks }),
          el("td", { text: p.sumber?.teks || "-" })
        )
      );
    });

    const chartCard = el(
      "section",
      { class: "surface-box" },
      el("h3", { class: "card-title", text: `Peringkat ${res.ukuran} (${res.tahun})` }),
      chartList
    );

    const tblId = "rank-table-caption";
    const tblCard = el(
      "section",
      { class: "surface-box table-section" },
      el(
        "div",
        { class: "table-head-row" },
        el("h3", { id: tblId, class: "card-title", text: "Rincian Angka & Sitasi" }),
        el("span", { class: "badge-verified", text: `${res.peringkat.length} Emiten` })
      ),
      el(
        "div",
        { tabindex: "0", role: "region", "aria-labelledby": tblId, class: "table-wrapper" },
        el(
          "table",
          { class: "data-table rank-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { scope: "col", text: "#" }),
              el("th", { scope: "col", text: "Emiten" }),
              el("th", { scope: "col", text: "Nilai" }),
              el("th", { scope: "col", text: "Sumber" })
            )
          ),
          tbody
        )
      )
    );

    const extras = (res.tidak_tersedia || []).map((t) =>
      renderNotice(`Tidak tersedia untuk ${t.emiten}`, t.alasan)
    );

    out.replaceChildren(el("div", { class: "compare-grid" }, chartCard, tblCard), ...extras);
  } catch (err) {
    out.replaceChildren(renderNotice("Galat", err.message));
  }
}

// ============================================================================
// Bootstrap Metadata from /api/meta
// ============================================================================
function fillSelect(selectEl, items, defaultVal) {
  selectEl.replaceChildren(
    ...items.map(([val, label]) => el("option", { value: val, selected: val === defaultVal }, label))
  );
}

async function init() {
  populateStarters();
  try {
    const meta = await fetchJson("/api/meta");
    state.meta = meta;

    // Groq sidebar settings
    const dot = document.getElementById("groq-dot");
    const statusText = document.getElementById("groq-status-text");
    if (meta.groq.key_terkonfigurasi) {
      dot.classList.add("ok");
      statusText.textContent = "Groq API · Terkonfigurasi";
    } else {
      dot.classList.add("warn");
      statusText.textContent = "Groq API · Key Belum Diatur";
    }
    fillSelect(
      document.getElementById("groq-model"),
      meta.groq.model_pilihan.map((m) => [m, m]),
      meta.groq.model_bawaan
    );

    // Emiten dropdowns & checkboxes
    const emitenOpts = meta.emiten.map((e) => [e.kode, `${e.kode} — ${e.nama}`]);
    fillSelect(document.getElementById("rs-emiten"), emitenOpts, "BBRI");
    fillSelect(document.getElementById("aa-emiten"), emitenOpts, "BBCA");
    fillSelect(document.getElementById("pt-emiten"), emitenOpts, "BBCA");
    fillSelect(document.getElementById("cb-emiten"), emitenOpts, "UNVR");

    const posOpts = meta.pos.map((p) => [p.kode, `${p.kode} (${p.nama})`]);
    fillSelect(document.getElementById("aa-pos"), posOpts, "laba_bersih_induk");
    fillSelect(document.getElementById("pt-pos"), posOpts, "laba_bersih_induk");

    const rasioOpts = meta.rasio.map((r) => [r.kode, `${r.kode} — ${r.nama}`]);
    fillSelect(document.getElementById("rs-nama"), rasioOpts, "roe");

    const ukuranOpts = [
      ...meta.rasio.map((r) => [r.kode, `[Rasio] ${r.kode} — ${r.nama}`]),
      ...posOpts,
    ];
    fillSelect(document.getElementById("bd-ukuran"), ukuranOpts, "laba_bersih_induk");

    const defaultTickers = new Set(["BBCA", "BBRI", "BMRI", "BRIS"]);
    const tickerWrap = document.getElementById("bd-tickers");
    tickerWrap.replaceChildren(
      ...meta.emiten.map((e) =>
        el(
          "label",
          { class: "ticker-chip" },
          el("input", { type: "checkbox", value: e.kode, checked: defaultTickers.has(e.kode) }),
          e.kode
        )
      )
    );

    // Coverage table & stats
    document.getElementById("coverage-pill").textContent = `${meta.emiten.length} Emiten · 2021–2025`;
    document.getElementById("stat-emiten").textContent = `${meta.emiten.length} Emiten`;
    const tbody = document.getElementById("emiten-table-body");
    tbody.replaceChildren(
      ...meta.emiten.map((e) =>
        el(
          "tr",
          {},
          el("th", { scope: "row", text: e.kode }),
          el("td", { text: e.nama }),
          el("td", { text: e.sektor || "-" }),
          el("td", { class: "mono", text: e.mata_uang || "-" }),
          el("td", { class: "mono", text: (e.tahun_laporan || []).join(", ") }),
          el("td", { class: "mono", text: (e.pdf || []).join(", ") || "-" })
        )
      )
    );
    document.getElementById("eval-markdown").textContent =
      meta.ringkasan_eval || "Belum ada file eval/hasil/ringkasan.md. Jalankan neraca-uji.";

    // Wire form submissions
    document.getElementById("form-rasio").addEventListener("submit", (e) => {
      e.preventDefault();
      jalankanRasio();
    });
    document.getElementById("form-angka").addEventListener("submit", (e) => {
      e.preventDefault();
      jalankanAngka();
    });
    document.getElementById("form-pertumbuhan").addEventListener("submit", (e) => {
      e.preventDefault();
      jalankanPertumbuhan();
    });
    document.getElementById("form-cari").addEventListener("submit", (e) => {
      e.preventDefault();
      jalankanCari();
    });
    document.getElementById("form-bandingkan").addEventListener("submit", (e) => {
      e.preventDefault();
      jalankanBandingkan();
    });

    // Preload initial deterministic views so switching tabs feels instant
    await Promise.all([jalankanRasio(), jalankanBandingkan()]);
  } catch (err) {
    document.getElementById("groq-status-text").textContent = "Database belum siap";
    chatFeed.prepend(renderNotice("Gagal memuat metadata", err.message));
  }
}

init();
