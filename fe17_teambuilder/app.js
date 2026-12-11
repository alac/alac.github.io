/**
 * FE Engage Team Composition.
 *
 * Pure client-side, no framework. Reads `window.FE_DATA` produced by
 * build-data.mjs. State lives in localStorage; see SPEC.md for the behavior.
 *
 * Two modes (SPEC §3): "composition" (default) and "picker". The mode is
 * UI-only and not persisted — every load starts in composition mode.
 */
(() => {
    'use strict';

    const DATA = window.FE_DATA;
    if (!DATA || !Array.isArray(DATA.characters)) {
        document.body.innerHTML = '<p class="fatal">data.js failed to load. Run <code>node build-data.mjs</code>.</p>';
        return;
    }

    const STORAGE_KEY = 'fe-engage-support/v1';
    const CHARACTERS = DATA.characters;
    const SUPPORTS = DATA.supports || {};
    const BY_NAME = new Map(CHARACTERS.map(c => [c.name, c]));
    const ORDER = new Map(CHARACTERS.map((c, i) => [c.name, i]));
    const ALL_NAMES = CHARACTERS.map(c => c.name);
    const SORTS = ['alpha', 'essential', 'inParty'];
    const WEAPON_ORDER = ['Sword', 'Lance', 'Axe', 'Bow', 'Tome', 'Staff', 'Arts', 'Knife', 'Special', 'Bullet'];
    const GROWTH_STATS = ['HP', 'Str', 'Mag', 'Dex', 'Spd', 'Def', 'Res', 'Lck', 'Bld'];
    const CLASS_TYPE_ORDER = ['Dragon', 'Cavalry', 'Flying', 'Armor', 'Covert', 'Mystical', 'Backup', 'Qi Adept'];
    const MODES = ['composition', 'picker'];
    // Two labels for the mode toggle: phones get the short one (CSS picks).
    const MODE_LABEL = '<span class="label-wide">Add Characters By Support</span>'
        + '<span class="label-narrow">Add By Support</span>';
    const CLASSES = DATA.classes || [];
    const CLASS_BY_NAME = new Map(CLASSES.map(c => [c.name, c]));
    const EMBLEMS = DATA.emblems || [];
    const EMBLEM_BY_NAME = new Map(EMBLEMS.map(e => [e.name, e]));
    // Expansion Pass (Wave 1-4) rings and bracelets; flagged by build-data.mjs.
    const DLC_EMBLEMS = new Set(EMBLEMS.filter(e => e.dlc).map(e => e.name));
    const INHERIT_MAX = 2;

    // All inheritable skills across Emblems: name -> { emblem, sp, desc, type }
    const INHERITABLE = new Map();
    for (const emblem of EMBLEMS) {
        for (const skill of emblem.skills) {
            if (/Inherit/i.test(skill.type) && skill.sp != null) {
                if (!INHERITABLE.has(skill.name)) {
                    INHERITABLE.set(skill.name, { emblem: emblem.name, dlc: Boolean(emblem.dlc), bond: skill.bond, sp: skill.sp, desc: skill.desc, type: skill.type, kind: skill.kind || 'other' });
                }
            }
        }
    }
    const INHERITABLE_LIST = [...INHERITABLE.entries()].map(([name, meta]) => ({ name, ...meta }))
        .sort((a, b) => a.name.localeCompare(b.name));

    // First chapter value seen for each chapter label (Prologue = 0, etc.).
    const CHAPTER_KEY = {};
    for (const c of CHARACTERS) {
        if (!(c.chapter in CHAPTER_KEY)) CHAPTER_KEY[c.chapter] = c.chapterKey;
    }

    // Only chapters where the story roster changes.
    const STORY_POINTS = [...new Set(
        CHARACTERS
            .filter(c => !c.dlc && !/^Paralogue/i.test(c.chapter))
            .map(c => c.chapter)
    )].sort((a, b) => CHAPTER_KEY[a] - CHAPTER_KEY[b]);

    const DEFAULT_STATE = () => ({
        chapter: STORY_POINTS[0] || 'Prologue',
        paralogue1: false,
        paralogue2: false,
        showAll: false,
        dlcEnabled: true,
        dlcEmblemsEnabled: true,
        sort: 'inParty',
        marks: {},            // name -> 'essential' | 'provisional'
        selected: null,
        assigns: {},          // name -> { cls, emblem, skills: [name, name] }
    });

    let state = DEFAULT_STATE();
    let mode = 'composition';  // UI-only; not persisted (SPEC §3)

    // ---- Tiny helpers -----------------------------------------------------
    const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));

    /** Portrait, or a monogram fallback when a character has no image.
     *  Portraits are wide dialogue crops; CSS object-position frames the face. */
    function avatarHtml(name, size = 'sm') {
        const c = BY_NAME.get(name);
        if (c && c.img) {
            return `<img class="avatar ${size}" src="${escapeHtml(c.img)}" alt="" decoding="async">`;
        }
        return `<span class="avatar ${size} avatar-mono" aria-hidden="true">${escapeHtml(name.charAt(0))}</span>`;
    }

    function chapterLabel(chapter) {
        if (chapter === 'Prologue') return 'Prologue';
        if (/^\d+$/.test(chapter)) return `Ch. ${chapter}`;
        return chapter; // 'Paralogue 1', 'DLC'
    }

    function isAvailable(c) {
        if (c.dlc) return state.dlcEnabled;
        if (state.showAll) return true;
        if (c.chapter === 'Paralogue 1') return state.paralogue1;
        if (c.chapter === 'Paralogue 2') return state.paralogue2;
        return CHAPTER_KEY[state.chapter] >= c.chapterKey;
    }

    function availabilityText(c) {
        if (isAvailable(c)) return '';
        if (c.dlc) return 'DLC (off)';
        return `Not yet — ${chapterLabel(c.chapter)}`;
    }

    /** Emblems from the Expansion Pass only count when that switch is on. */
    function emblemEnabled(name) {
        return !DLC_EMBLEMS.has(name) || state.dlcEmblemsEnabled;
    }

    const dlcTagHtml = () => '<span class="dlc-tag" title="Expansion Pass (DLC)">DLC</span>';

    function neighbors(name, universe) {
        return (SUPPORTS[name] || []).filter(n => universe.has(n));
    }

    // ---- DOM --------------------------------------------------------------
    const el = {
        chapter: document.getElementById('chapter'),
        para1: document.getElementById('para1'),
        para2: document.getElementById('para2'),
        showAll: document.getElementById('showAll'),
        dlc: document.getElementById('dlc'),
        dlcEmblems: document.getElementById('dlc-emblem'),
        sort: document.getElementById('sort'),
        reset: document.getElementById('reset'),
        settings: document.getElementById('settings'),
        settingsDialog: document.getElementById('settings-dialog'),
        settingsClose: document.getElementById('settings-close'),
        settingsDone: document.getElementById('settings-done'),
        mode: document.getElementById('mode'),
        addCharacters: document.getElementById('add-characters'),
        pickerControls: document.querySelector('.picker-controls'),
        compositionPanel: document.getElementById('composition-panel'),
        pickerLayout: document.getElementById('picker-layout'),
        list: document.getElementById('roster-list'),
        panel: document.getElementById('roster-panel'),
        details: document.getElementById('details'),
        pickerDialog: document.getElementById('picker-dialog'),
        pickerTitle: document.getElementById('picker-dialog-title'),
        pickerBody: document.getElementById('picker-dialog-body'),
        pickerClose: document.getElementById('picker-dialog-close'),
    };
    const fields = {
        chapter: document.getElementById('chapter-field'),
        para1: document.getElementById('para1-field'),
        para2: document.getElementById('para2-field'),
    };

    // ---- Assignments (class / Emblem / inherited skills) ------------------
    function assigned(name) {
        return state.assigns[name] || {};
    }

    /** Catalogue key for a class row as used by the character data
     *  (`Noble` + character `Céline` -> `Noble (Céline)`).
     *  Falls back to the plain name when no hinted variant matches. */
    function catalogueKey(clsName, charName) {
        if (CLASS_BY_NAME.has(clsName)) return clsName;
        const variants = CLASSES.filter(c => c.base === clsName && c.hint);
        const wanted = charName.toLowerCase();
        const match = variants.find(c => c.hint.toLowerCase().replace(/\.$/, '') === wanted
            || wanted.startsWith(c.hint.toLowerCase().replace(/\.$/, '')));
        return match ? match.name : clsName;
    }

    /** Effective class for a team member: assigned override, else base class. */
    function effectiveClass(name) {
        const a = assigned(name);
        if (a.cls) return a.cls;
        const c = BY_NAME.get(name);
        return c ? catalogueKey(c.cls, name) : null;
    }

    /** Catalogue entry behind a member's current class.
     *  Some base classes exist only as variants (`Paladin` is stored as
     *  `Paladin (Sword/Lance/Axe)`), so the character's own weapon list picks
     *  the variant that matches, falling back to the first one. */
    function classEntryFor(name) {
        const a = assigned(name);
        if (a.cls) return CLASS_BY_NAME.get(a.cls) || null;
        const c = BY_NAME.get(name);
        if (!c) return null;
        const exact = CLASS_BY_NAME.get(c.cls);
        if (exact) return exact;
        const base = (c.cls || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
        const variants = CLASSES.filter(entry => entry.base === base);
        if (!variants.length) return null;
        // Compare on the bare weapon type: the class table says `Special`
        // where the DLC backfill says `Special (Dragonstone)`.
        const setOf = list => list.map(weaponKey).sort().join('|');
        const wanted = setOf(c.weapons || []);
        return variants.find(v => setOf(v.weapons) === wanted) || variants[0];
    }

    /** Weapon ranks (incl. innate-proficiency bump) for a member.
     *  Ranks come from the class catalogue; `^` marks ranks that bump one
     *  letter if the character has that weapon innately. Returns
     *  [{ weapon, rank }] for the effective class. */
    function weaponRanksFor(name) {
        const entry = classEntryFor(name);
        const c = BY_NAME.get(name);
        const innate = c && c.innate;
        if (!entry) {
            // Fall back to the character's known weapons (DLC backfill etc.).
            return (c && c.weapons || []).map(w => ({ weapon: w, rank: '' }));
        }
        return entry.weapons.map((w, i) => {
            let rank = entry.ranks[i] || '';
            if (innate && rank.endsWith('^') && w === innate) {
                rank = bumpRank(rank.replace(/\^$/, ''));
            } else {
                rank = rank.replace(/[*/^]$/, '');
            }
            return { weapon: w, rank };
        });
    }

    const RANK_ORDER = ['E', 'D', 'C', 'B', 'A', 'S'];
    function bumpRank(rank) {
        const i = RANK_ORDER.indexOf(rank);
        return i >= 0 && i < RANK_ORDER.length - 1 ? RANK_ORDER[i + 1] : rank;
    }

    /** Weapon levels for a team member, from their effective class. */
    function weaponsFor(name) {
        return weaponRanksFor(name).map(p => (
            p.rank ? `${p.weapon} ${p.rank}` : p.weapon
        ));
    }

    // ---- Growths ----------------------------------------------------------
    /** Per-stat growth breakdown for a member in a class catalogue entry:
     *  `{ HP: { personal, cls, total }, ... }`. A unit's growth in a class is
     *  its personal growth plus the class growth; Jean's `Expertise` doubles
     *  the class part (`growthMult` in data.js). */
    function growthBreakdown(name, entry) {
        const c = BY_NAME.get(name) || {};
        const personal = c.growths || {};
        const mult = c.growthMult || 1;
        const cls = entry && entry.growths ? entry.growths : {};
        const out = {};
        for (const stat of GROWTH_STATS) {
            const base = personal[stat] || 0;
            const fromClass = (cls[stat] || 0) * mult;
            out[stat] = { personal: base, cls: fromClass, total: base + fromClass };
        }
        return out;
    }

    /** Full growth table (Total / Class / Base) for the composition page. */
    function growthTableHtml(name, entry) {
        const b = growthBreakdown(name, entry);
        const mult = (BY_NAME.get(name) || {}).growthMult || 1;
        const clsLabel = mult === 2 ? 'Class \u00d72' : 'Class';
        const row = (kind, label) => `<tr class="g-${kind}"><th scope="row">${label}</th>${
            GROWTH_STATS.map((stat) => {
                const cell = b[stat];
                const tip = kind === 'total'
                    ? `Total growth in ${entry ? entry.name : 'class'}`
                    : kind === 'cls'
                        ? `+${cell.cls} from class${mult === 2 ? ' (doubled by Expertise)' : ''}`
                        : `${cell.personal} personal growth`;
                return `<td title="${escapeHtml(tip)}">${cell[kind]}</td>`;
            }).join('')
        }</tr>`;
        return `<table class="growth-table">
            <thead><tr><th class="g-label" scope="col">Growths</th>${GROWTH_STATS.map(s => `<th scope="col">${s}</th>`).join('')}</tr></thead>
            <tbody>
                ${row('total', 'Total')}
                ${row('cls', clsLabel)}
                ${row('personal', 'Base')}
            </tbody>
        </table>${mult === 2 ? '<p class="growth-note">Class growths doubled by Expertise.</p>' : ''}`;
    }

    /** Compact one-line growth chips (used under each class-picker row). */
    function growthChipsHtml(name, entry) {
        const b = growthBreakdown(name, entry);
        return GROWTH_STATS.map(stat => {
            const cell = b[stat];
            const tip = `${cell.total} = ${cell.personal} base + ${cell.cls} class`;
            return `<span class="gchip" title="${escapeHtml(tip)}"><b>${stat}</b>${cell.total}</span>`;
        }).join('');
    }

    // ---- Persistence ------------------------------------------------------
    function saveState() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
    }

    function loadState() {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { saved = null; }
        if (!saved || typeof saved !== 'object') return;

        const next = DEFAULT_STATE();
        if (STORY_POINTS.includes(saved.chapter)) next.chapter = saved.chapter;
        next.paralogue1 = !!saved.paralogue1;
        next.paralogue2 = !!saved.paralogue2;
        next.showAll = !!saved.showAll;
        // Availability defaults to everything on; only an explicit `false`
        // turns a DLC switch off.
        next.dlcEnabled = saved.dlcEnabled !== false;
        next.dlcEmblemsEnabled = saved.dlcEmblemsEnabled !== false;
        if (SORTS.includes(saved.sort)) next.sort = saved.sort;

        if (saved.marks && typeof saved.marks === 'object') {
            for (const [name, mark] of Object.entries(saved.marks)) {
                if (BY_NAME.has(name) && (mark === 'essential' || mark === 'provisional')) {
                    next.marks[name] = mark;
                }
            }
        }
        if (saved.assigns && typeof saved.assigns === 'object') {
            for (const [name, a] of Object.entries(saved.assigns)) {
                if (!BY_NAME.has(name) || !a || typeof a !== 'object') continue;
                const clean = {};
                if (CLASS_BY_NAME.has(a.cls)) clean.cls = a.cls;
                if (EMBLEM_BY_NAME.has(a.emblem)) clean.emblem = a.emblem;
                if (Array.isArray(a.skills)) {
                    clean.skills = a.skills
                        .filter(s => typeof s === 'string' && INHERITABLE.has(s))
                        .slice(0, INHERIT_MAX);
                }
                if (Object.keys(clean).length) next.assigns[name] = clean;
            }
        }
        if (saved.selected && BY_NAME.has(saved.selected)) next.selected = saved.selected;
        state = next;
    }

    // ---- Derived context --------------------------------------------------
    function buildContext() {
        const universe = new Set();
        for (const c of CHARACTERS) {
            if (!c.dlc || state.dlcEnabled) universe.add(c.name);
        }

        const roster = new Set();
        const essential = new Set();
        for (const [name, mark] of Object.entries(state.marks)) {
            if (!universe.has(name)) continue; // inactive DLC marks ignored while disabled
            if (mark === 'provisional') roster.add(name);
            else if (mark === 'essential') { roster.add(name); essential.add(name); }
        }
        return { universe, roster, essential };
    }

    function counts(name, ctx) {
        let ess = 0;
        let party = 0;
        for (const n of neighbors(name, ctx.universe)) {
            if (ctx.essential.has(n)) ess++;
            if (ctx.roster.has(n)) party++;
        }
        return { ess, party };
    }

    function universeNames() {
        return ALL_NAMES.filter(name => !BY_NAME.get(name).dlc || state.dlcEnabled);
    }

    function sortList(names, ctx) {
        const arr = names.slice();
        const alpha = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });

        if (state.sort === 'alpha') {
            arr.sort(alpha);
            return arr;
        }

        const cached = new Map(names.map(name => [name, counts(name, ctx)]));
        arr.sort((a, b) => {
            const ca = cached.get(a);
            const cb = cached.get(b);
            const primary = state.sort === 'essential' ? cb.ess - ca.ess : cb.party - ca.party;
            if (primary) return primary;
            const secondary = state.sort === 'essential' ? cb.party - ca.party : cb.ess - ca.ess;
            if (secondary) return secondary;
            return alpha(a, b);
        });
        return arr;
    }

    // ---- Rendering: roster list ------------------------------------------
    function rowHtml(name, ctx) {
        const c = BY_NAME.get(name);
        const { ess, party } = counts(name, ctx);
        const mark = state.marks[name] || '';
        const available = isAvailable(c);
        const chip = mark === 'essential'
            ? '<span class="chip e">E</span>'
            : mark === 'provisional'
                ? '<span class="chip p">P</span>'
                : '<span class="chip empty" aria-hidden="true"></span>';
        const badge = available ? '' : `<span class="badge">${escapeHtml(availabilityText(c).replace(/^Not yet — /, ''))}</span>`;
        const selected = state.selected === name ? ' selected' : '';
        const dim = available ? '' : ' unavailable';
        const focusEss = escapeHtml(`${name}|essential`);
        const focusProv = escapeHtml(`${name}|provisional`);

        return `<li class="row${selected}${dim}" data-name="${escapeHtml(name)}">
            <div class="row-main">
                ${avatarHtml(name, 'sm')}
                ${chip}
                <span class="counter" title="${ess} Essential supports · ${party} in roster">[${ess} / ${party}]</span>
                <button type="button" class="name-btn" data-action="select" data-name="${escapeHtml(name)}">${escapeHtml(name)}</button>
                ${c.dlc ? dlcTagHtml() : ''}
                ${badge}
            </div>
            <div class="checks">
                <label><input type="checkbox" data-focus="${focusEss}" data-action="mark" data-name="${escapeHtml(name)}" data-mark="essential"${mark === 'essential' ? ' checked' : ''}> <span>Essential</span></label>
                <label><input type="checkbox" data-focus="${focusProv}" data-action="mark" data-name="${escapeHtml(name)}" data-mark="provisional"${mark === 'provisional' ? ' checked' : ''}> <span>Provisional</span></label>
            </div>
        </li>`;
    }

    function renderRoster(ctx) {
        const names = sortList(universeNames(), ctx);
        const scrollTop = el.panel.scrollTop;
        const active = document.activeElement;
        const focusKey = active && active.dataset ? active.dataset.focus || null : null;

        el.list.innerHTML = names.map(name => rowHtml(name, ctx)).join('');
        el.panel.scrollTop = scrollTop;

        if (focusKey) {
            const match = [...el.list.querySelectorAll('[data-focus]')]
                .find(node => node.dataset.focus === focusKey);
            if (match) match.focus({ preventScroll: true });
        }
    }

    function updateSelectionClasses() {
        for (const li of el.list.children) {
            li.classList.toggle('selected', li.dataset.name === state.selected);
        }
    }

    // ---- Rendering: details ----------------------------------------------
    function recruitmentHtml(c) {
        if (c.dlc) return 'Fell Xenologue (DLC)';
        const label = escapeHtml(chapterLabel(c.chapter));
        if (!c.missable) return label;
        return `${label} <span class="warn" title="${escapeHtml(c.how)}" role="img" aria-label="Missable: ${escapeHtml(c.how)}">⚠</span>`;
    }

    function tableHtml(names, { showStatus = false, showAvailability = false, empty = 'None.' } = {}) {
        if (!names.length) return `<p class="table-empty">${escapeHtml(empty)}</p>`;

        const rows = names.map(name => {
            const c = BY_NAME.get(name);
            const mark = state.marks[name];
            let status = '';
            let rowClass = '';
            if (showStatus) {
                if (mark === 'essential') { status = '<span class="chip e">E</span>'; rowClass = ' class="essential"'; }
                else if (mark === 'provisional') { status = '<span class="chip p">P</span>'; rowClass = ' class="provisional"'; }
            } else if (showAvailability) {
                const text = availabilityText(c);
                if (text) status = `<span class="badge">${escapeHtml(text)}</span>`;
            }
            return `<tr${rowClass}><td>${escapeHtml(name)}</td><td>${escapeHtml(c.cls)}</td><td>${recruitmentHtml(c)}</td><td>${status}</td></tr>`;
        }).join('');

        return `<table>
            <thead><tr><th>Name</th><th>Class</th><th>Recruitment</th><th class="status-col"></th></tr></thead>
            <tbody>${rows}</tbody>
        </table>`;
    }

    function renderDetails(ctx) {
        const name = state.selected;
        if (!name || !ctx.universe.has(name)) {
            el.details.innerHTML = '<div class="details-empty">Select a character to see their support connections.</div>';
            return;
        }

        const c = BY_NAME.get(name);
        const nSet = new Set(neighbors(name, ctx.universe));
        const supportedParty = [...nSet].filter(x => ctx.roster.has(x));
        const unsupportedParty = ALL_NAMES.filter(x => ctx.roster.has(x) && x !== name && !nSet.has(x));
        const supportedNotParty = [...nSet].filter(x => !ctx.roster.has(x));

        supportedParty.sort((a, b) => {
            const ra = state.marks[a] === 'essential' ? 0 : 1;
            const rb = state.marks[b] === 'essential' ? 0 : 1;
            return ra - rb || ORDER.get(a) - ORDER.get(b);
        });
        unsupportedParty.sort((a, b) => ORDER.get(a) - ORDER.get(b));
        supportedNotParty.sort((a, b) => ORDER.get(a) - ORDER.get(b));

        el.details.innerHTML = `
            <div class="detail-head">
                ${avatarHtml(name, 'lg')}
                <div>
                    <h2>${escapeHtml(name)}</h2>
                    <p class="meta">${escapeHtml(c.cls)} · ${recruitmentHtml(c)}</p>
                </div>
            </div>
            <section class="table-section">
                <h3>Supported Party Members <span class="count">${supportedParty.length}</span></h3>
                ${tableHtml(supportedParty, { showStatus: true, empty: 'No roster members this unit supports.' })}
            </section>
            <section class="table-section">
                <h3>Unsupported Party Members <span class="count">${unsupportedParty.length}</span></h3>
                ${tableHtml(unsupportedParty, { showStatus: true, empty: 'This unit supports everyone in your roster.' })}
            </section>
            <section class="table-section">
                <h3>Supported But-Not-Party-Members <span class="count">${supportedNotParty.length}</span></h3>
                ${tableHtml(supportedNotParty, { showAvailability: true, empty: 'No unmarked support partners.' })}
            </section>`;
    }

    // ---- Composition mode -------------------------------------------------
    function weaponKey(value) {
        return value.replace(/\s*\([^)]*\)\s*$/, '').trim();
    }

    function renderComposition() {
        const ctx = buildContext();
        const party = ALL_NAMES
            .filter(name => ctx.roster.has(name))
            .sort((a, b) => ORDER.get(a) - ORDER.get(b));

        if (!party.length) {
            el.compositionPanel.innerHTML = `
                <div class="composition-empty">
                    <div class="empty-card">
                        <div class="empty-mark" aria-hidden="true">◆</div>
                        <h2>No team members yet</h2>
                        <p>Pick who you're taking into the endgame. Mark units <b>Essential</b> to lock them in,
                        or <b>Provisional</b> while you're still deciding.</p>
                        <div class="empty-actions">
                            <button type="button" class="primary" data-empty-action="roster">Add Characters</button>
                            <button type="button" data-empty-action="support">Add Characters By Support</button>
                        </div>
                    </div>
                </div>`;
            return;
        }

        const markChip = name => {
            const mark = state.marks[name];
            if (mark === 'essential') return '<span class="chip e">E</span>';
            if (mark === 'provisional') return '<span class="chip p">P</span>';
            return '';
        };

        const essentialCount = party.filter(n => state.marks[n] === 'essential').length;
        const header = `<header class="comp-head">
            <div>
                <h1>Team Composition</h1>
                <p class="comp-sub">${party.length} unit${party.length === 1 ? '' : 's'} \u00b7 ${essentialCount} essential \u00b7 ${party.length - essentialCount} provisional</p>
            </div>
        </header>`;

        const sections = party.map(name => {
            const c = BY_NAME.get(name);
            const a = assigned(name);
            const clsName = effectiveClass(name);
            const cls = classEntryFor(name);
            const weapons = weaponsFor(name);
            const weaponText = weapons.length ? weapons.join(', ') : '—';
            const lv5Skill = cls && cls.lv5Skill && cls.lv5Skill !== '—' ? cls.lv5Skill : '';
            const lv5Desc = cls && cls.lv5Desc ? cls.lv5Desc : '';
            const lv5Text = lv5Skill
                ? `<div class="lv5"><span class="lv5-name">${escapeHtml(lv5Skill)}</span>${lv5Desc ? `<span class="lv5-desc"> — ${escapeHtml(lv5Desc)}</span>` : ''}</div>`
                : '';
            const skillNames = (a.skills || []).filter(Boolean);
            const emblemName = a.emblem || '';
            const emblem = emblemName ? EMBLEM_BY_NAME.get(emblemName) : null;

            // Personal skill comes from data.js (c.personal + c.personalDesc).
            const personal = c.personal || '—';
            const personalDesc = c.personalDesc || '';

            const inherited = skillNames.map(s => {
                const meta = INHERITABLE.get(s);
                return { name: s, desc: meta ? meta.desc : '', sp: meta ? meta.sp : null, emblem: meta ? meta.emblem : '' };
            });
            const inheritDesc = inherited.length
                ? `<div class="skill-desc-list">${inherited.map(s => `
                        <div class="skill-desc-row"><span class="skill-name">${escapeHtml(s.name)}</span>${s.emblem ? `<span class="skill-src">(${escapeHtml(s.emblem)})</span>` : ''}${s.desc ? `<span class="skill-desc"> — ${escapeHtml(s.desc)}</span>` : ''}</div>`).join('')}</div>`
                : '';
            const skillsBtnLabel = skillNames.length ? 'Change' : 'Add skills';

            const statusCls = state.marks[name] === 'essential' ? ' essential'
                : state.marks[name] === 'provisional' ? ' provisional' : '';
            return `<section class="member-section${statusCls}">
                <h3>${avatarHtml(name, 'md')}${markChip(name)}<span class="member-name">${escapeHtml(name)}</span><span class="member-meta">${escapeHtml(clsName)} · ${escapeHtml(chapterLabel(c.chapter))}</span></h3>
                <table class="member-table">
                    <tbody>
                        <tr><th scope="row">Class</th><td><div class="class-cell"><div class="class-line"><button type="button" class="link-btn" data-assign="cls" data-name="${escapeHtml(name)}">${escapeHtml(clsName)}</button>${cls && cls.type ? `<span class="type-pill" title="Class type">${escapeHtml(cls.type)}</span>` : ''}</div>${lv5Text ? `<div class="skill-hint">Lv5: ${lv5Text}</div>` : ''}</div></td></tr>
                        <tr class="growths-row"><td colspan="2">${growthTableHtml(name, cls)}</td></tr>
                        <tr><th scope="row">Weapon levels</th><td>${escapeHtml(weaponText)}</td></tr>
                        <tr><th scope="row">Personal Skill</th><td>${personalDesc
                            ? `<div class="skill-name">${escapeHtml(personal)}</div><div class="skill-desc">${escapeHtml(personalDesc)}</div>`
                            : escapeHtml(personal)}</td></tr>
                        <tr><th scope="row">Inherited Skills</th><td><div class="class-cell">${inheritDesc || '<div class="tbd">none</div>'}<button type="button" class="link-btn" data-assign="skills" data-name="${escapeHtml(name)}">${skillsBtnLabel}</button></div></td></tr>
                        <tr><th scope="row">Assigned Emblem</th><td>${emblem
                            ? `<div class="emblem-row"><button type="button" class="link-btn" data-assign="emblem" data-name="${escapeHtml(name)}">${escapeHtml(emblem.name)}</button>${emblem.dlc ? dlcTagHtml() : ''}<span class="emblem-types">${(emblem.weapons || []).map(w => `<span class="wtag">${escapeHtml(w)}</span>`).join('')}</span></div>`
                            : `<button type="button" class="link-btn tbd" data-assign="emblem" data-name="${escapeHtml(name)}">none</button>`}</td></tr>
                    </tbody>
                </table>
                ${emblem ? renderEmblemSummary(emblem) : ''}
            </section>`;
        }).join('');

        // Weapon coverage from each member's *current* class: the class's own
        // weapon set, at the rank that character actually gets (innate bump
        // included). The who-list carries the rank: "Céline (S)".
        const byWeapon = new Map();
        for (const name of party) {
            const seen = new Set();
            for (const { weapon, rank } of weaponRanksFor(name)) {
                const type = weaponKey(weapon);
                if (!type || seen.has(type)) continue;
                seen.add(type);
                if (!byWeapon.has(type)) byWeapon.set(type, []);
                byWeapon.get(type).push({ name, rank });
            }
        }
        const orderIndex = type => {
            const index = WEAPON_ORDER.indexOf(type);
            return index === -1 ? WEAPON_ORDER.length : index;
        };
        const weaponsCovered = [...byWeapon.entries()].sort((a, b) => (
            b[1].length - a[1].length
            || orderIndex(a[0]) - orderIndex(b[0])
            || a[0].localeCompare(b[0])
        ));

        // Class types present in the party (Dragon / Cavalry / Armor / Covert …),
        // derived from each member's current class.
        const byClassType = new Map();
        for (const name of party) {
            const entry = classEntryFor(name);
            if (!entry || !entry.type) continue;
            if (!byClassType.has(entry.type)) byClassType.set(entry.type, []);
            byClassType.get(entry.type).push(name);
        }
        const typeIndex = type => {
            const index = CLASS_TYPE_ORDER.indexOf(type);
            return index === -1 ? CLASS_TYPE_ORDER.length : index;
        };
        const classTypes = [...byClassType.entries()].sort((a, b) => (
            b[1].length - a[1].length
            || typeIndex(a[0]) - typeIndex(b[0])
            || a[0].localeCompare(b[0])
        ));

        const whoList = users => users.map(u => (
            typeof u === 'string' ? escapeHtml(u) : `${escapeHtml(u.name)}${u.rank ? ` (${escapeHtml(u.rank)})` : ''}`
        )).join(', ');

        el.compositionPanel.innerHTML = `${header}${sections}
            <div class="coverage-board">
                <section class="table-section coverage">
                    <h3>Weapon Coverage <span class="count">${weaponsCovered.length}</span></h3>
                    ${weaponsCovered.length ? `<table>
                        <thead><tr><th>Weapon</th><th>Units</th><th>Who (rank)</th></tr></thead>
                        <tbody>${weaponsCovered.map(([type, users]) => (
                            `<tr><td>${escapeHtml(type)}</td><td>${users.length}</td><td>${whoList(users)}</td></tr>`
                        )).join('')}</tbody>
                    </table>` : '<p class="table-empty">No weapons.</p>'}
                </section>
                <section class="table-section coverage">
                    <h3>Class Types <span class="count">${classTypes.length}</span></h3>
                    ${classTypes.length ? `<table>
                        <thead><tr><th>Type</th><th>Units</th><th>Who</th></tr></thead>
                        <tbody>${classTypes.map(([type, names]) => (
                            `<tr><td><span class="type-pill">${escapeHtml(type)}</span></td><td>${names.length}</td><td>${whoList(names)}</td></tr>`
                        )).join('')}</tbody>
                    </table>` : '<p class="table-empty">No class types.</p>'}
                </section>
            </div>`;
    }

    // ---- Picker dialog (class / Emblem / skills) ---------------------------

    /** Base name for a skill that has tiered versions.
     *  `Sword Agility 3` -> 'Sword Agility', `Avoid +15` -> 'Avoid',
     *  `Unyielding++` -> 'Unyielding'. */
    function skillFamily(name) {
        const plusNum = name.match(/^(.*?)\s\+\d+$/);   // Avoid +15
        if (plusNum) return plusNum[1];
        const numbered = name.match(/^(.*?)\s+\d+$/);    // Sword Agility 3
        if (numbered) return numbered[1];
        const plussed = name.match(/^(.*?)(\+{1,})$/);    // Unyielding++
        if (plussed) return plussed[1];
        return name;
    }

    /** Group an Emblem's skills into families, ordered by first bond level.
     *  Returns [{ family, skills: [...] }], each list sorted by bond. */
    function groupEmblemSkills(emblem) {
        const families = new Map();
        for (const s of emblem.skills) {
            const key = skillFamily(s.name);
            if (!families.has(key)) families.set(key, []);
            families.get(key).push(s);
        }
        const groups = [...families.entries()].map(([family, skills]) => ({
            family,
            skills: skills.slice().sort((a, b) => a.bond - b.bond),
            first: Math.min(...skills.map(s => s.bond)),
        }));
        groups.sort((a, b) => a.first - b.first || a.family.localeCompare(b.family));
        return groups;
    }

    /** Might badge for an Engage Weapon, prefixed to its description. */
    function mtHtml(s) {
        return s.mt == null ? '' : `<span class="mt-chip" title="Might">${s.mt} MT</span> `;
    }

    /** One `Label: value` field in a skill block's meta line. */
    function skillField(label, value) {
        return `<span class="sk-field"><b>${escapeHtml(label)}:</b> ${escapeHtml(String(value))}</span>`;
    }

    /** One skill as a self-contained block (name / meta / description), so a
     *  long type plus a long description can wrap instead of pushing a table
     *  wide open at narrow widths. */
    function emblemSkillBlock(s, member = false) {
        // Group members omit the type (it lives on the family head block).
        const meta = [member ? '' : skillField('Type', s.type), skillField('Bond', s.bond), skillField('Sp', s.sp == null ? '—' : s.sp)]
            .filter(Boolean).join('');
        return `<div class="skill-block${member ? ' skill-member' : ''}">
            <div class="sk-name">${escapeHtml(s.name)}</div>
            <div class="sk-meta">${meta}</div>
            <div class="sk-desc"><span class="sk-label">Description:</span> ${mtHtml(s)}${typeTagHtml(s)}${escapeHtml(s.desc)}</div>
        </div>`;
    }

    /** Render one Emblem's skills as a list of blocks. Tiered families get a
     *  head block (family name + type) followed by their member blocks, so the
     *  whole Emblem can be skimmed top-to-bottom in one pass:
     *    Avoid  (3)  Type: Inheritable
     *      Avoid +10      Bond: 1  Sp: 500  Description: …
     *      …
     *    Divine Speed   Type: Engage Skill  Bond: 1  Sp: —  Description: … */
    function emblemEngageAttacks(emblem) {
        return emblem.skills.filter(s => /^Engage Attack/.test(s.type));
    }

    function emblemEngageWeapons(emblem) {
        return emblem.skills.filter(s => /^Engage Weapon/.test(s.type))
            .slice().sort((a, b) => a.bond - b.bond);
    }

    /** One entry per non-attack/non-weapon skill family (its highest version),
     *  skipping Unlock markers. Used for the compact "Other:" line. */
    function emblemOtherSkills(emblem) {
        const skip = new Set(
            [...emblemEngageAttacks(emblem), ...emblemEngageWeapons(emblem)].map(s => s.name)
        );
        const out = [];
        for (const group of groupEmblemSkills(emblem)) {
            const rest = group.skills.filter(s => !skip.has(s.name) && s.type !== 'Unlock');
            if (rest.length) out.push(rest[rest.length - 1]); // highest tier
        }
        return out;
    }

    /**
     * Engage Weapons locked to a class type (Tiki's breaths, Byleth's gear)
     * name their eligible types in the skill type; show them the way datamined
     * descriptions tag class-conditional effects: `[Armor]`, `[Backup, …]`.
     */
    function typeTagHtml(s) {
        if (!s.types || !s.types.length) return '';
        const label = s.types.join(', ');
        return `<span class="type-tag" title="Usable only by: ${escapeHtml(label)}">[${escapeHtml(label)}]</span> `;
    }

    /** One row of the label / bond / description grid. */
    function engageRow(s, withBond) {
        return `<div class="eg-name">${escapeHtml(s.name)}</div>
            <div class="eg-bond">${withBond && s.bond ? `B${s.bond}` : ''}</div>
            <div class="eg-desc">${mtHtml(s)}${typeTagHtml(s)}${escapeHtml(s.desc)}</div>`;
    }

    function engageGrid(skills, withBond) {
        if (!skills.length) return '<div class="eg-name tbd">none</div><div></div><div></div>';
        return skills.map(s => engageRow(s, withBond)).join('');
    }

    /** Engage Attack + Engage Weapons for an assigned Emblem, followed by the
     *  expandable full skill table. */
    function renderEmblemSummary(emblem) {
        return `<div class="emblem-summary">
            <div class="emblem-sect">
                <div class="emblem-sect-label">Engage Attack</div>
                <div class="emblem-grid">${engageGrid(emblemEngageAttacks(emblem), false)}</div>
            </div>
            <div class="emblem-sect">
                <div class="emblem-sect-label">Engage Weapons</div>
                <div class="emblem-grid">${engageGrid(emblemEngageWeapons(emblem), true)}</div>
            </div>
            <details class="emblem-details"><summary>All skills — ${escapeHtml(emblem.name)}</summary>${renderEmblemSkills(emblem)}</details>
        </div>`;
    }

    function renderEmblemSkills(emblem) {
        const groups = groupEmblemSkills(emblem);
        const blocks = groups.map(g => {
            if (g.skills.length === 1) {
                return emblemSkillBlock(g.skills[0]);
            }
            const types = [...new Set(g.skills.map(s => s.type))].join(', ');
            return `<div class="skill-block skill-group-head">
                <div class="sk-name">${escapeHtml(g.family)}<span class="group-count">(${g.skills.length})</span></div>
                <div class="sk-meta">${skillField('Type', types)}</div>
            </div>` + g.skills.map(s => emblemSkillBlock(s, true)).join('');
        }).join('');
        return `<div class="emblem-groups"><div class="emblem-skill-list">${blocks}</div></div>`;
    }

    // ---- Picker filters ---------------------------------------------------
    // Kept across re-renders of the dialog body and reset when a picker is
    // opened fresh. Only one weapon filter is active at a time.
    const pickerFilter = { weapon: null, kind: null, query: '', emblem: null, showBase: false };
    const resetPickerFilter = () => {
        pickerFilter.weapon = null;
        pickerFilter.kind = null;
        pickerFilter.query = '';
        pickerFilter.emblem = null;
        pickerFilter.showBase = false; // base classes start hidden
    };

    const SKILL_KINDS = [
        ['stat', 'Stat'],
        ['assist', 'Assist'],
        ['weapon', 'Weapon'],
        ['combat', 'Combat'],
        ['other', 'Other'],
    ];

    function filterChips(values, active, key = 'weapon') {
        const chip = (value, label) => `<button type="button" class="fchip${value === active ? ' active' : ''}" data-filter="${key}" data-value="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
        return [chip('', 'All'), ...values.map(v => (Array.isArray(v) ? chip(v[0], v[1]) : chip(v, v)))].join('');
    }

    /** Base classes carry no Lv5 class skill. Thief, Dancer and the DLC lines
     *  do have one, so they stay visible — unpromoted but not "base". */
    const isBaseClass = cls => !cls.lv5Skill || cls.lv5Skill === '—';

    /** Classes the character may take, filtered by the active weapon chip.
     *  Base classes are hidden by default; the current class always shows so
     *  the selected row (and its Default button) stays reachable. */
    function renderClassPicker(name, a) {
        const current = effectiveClass(name);
        const avail = (DATA.charClasses || {})[name] || CLASSES.map(c => c.name);
        const availSet = new Set(avail);
        const visible = CLASSES.filter(cls => availSet.has(cls.name));
        const weapons = WEAPON_ORDER.filter(w => visible.some(cls => cls.weapons.includes(w)));
        if (pickerFilter.weapon && !weapons.includes(pickerFilter.weapon)) pickerFilter.weapon = null;

        const shown = visible.filter(cls => {
            if (pickerFilter.weapon && !cls.weapons.includes(pickerFilter.weapon)) return false;
            if (!pickerFilter.showBase && isBaseClass(cls) && cls.name !== current) return false;
            return true;
        });
        const baseHidden = pickerFilter.showBase ? 0
            : visible.filter(isBaseClass).length - shown.filter(isBaseClass).length;

        const rows = shown.map(cls => {
            const sel = cls.name === current ? ' class="selected-row"' : '';
            const weaponsText = cls.weapons.map((w, i) => (
                cls.ranks && cls.ranks[i] ? `${w} ${String(cls.ranks[i]).replace(/[*/^]$/, '')}` : w
            )).join(', ') || '—';
            const lv5 = cls.lv5Skill && cls.lv5Skill !== '—'
                ? `<span class="lv5-name">${escapeHtml(cls.lv5Skill)}</span>${cls.lv5Desc ? `<span class="lv5-desc"> — ${escapeHtml(cls.lv5Desc)}</span>` : ''}`
                : '—';
            const label = cls.name === current ? 'Default' : 'Assign';
            return `<tr${sel}><td>${escapeHtml(cls.name)}${cls.type ? ` <span class="type-pill">${escapeHtml(cls.type)}</span>` : ''}</td><td>${escapeHtml(weaponsText)}</td><td>${lv5}</td><td><button type="button" class="link-btn" data-pick="cls" data-name="${escapeHtml(name)}" data-value="${escapeHtml(cls.name)}">${label}</button></td></tr>
                <tr class="growth-sub"><td colspan="4"><span class="gsub-label">Growths</span><span class="gchips">${growthChipsHtml(name, cls)}</span></td></tr>`;
        }).join('');

        el.pickerBody.innerHTML = `
            <div class="filter-bar">${filterChips(weapons, pickerFilter.weapon)}
                <label class="filter-check" title="Base classes have no class skill. Thief, Dancer and DLC classes do, so they stay listed.">
                    <input type="checkbox" id="show-base"${pickerFilter.showBase ? ' checked' : ''}>
                    <span>Base classes</span>
                </label>
                <span class="filter-count">${shown.length} classes${baseHidden ? ` \u00b7 ${baseHidden} base hidden` : ''}</span>
            </div>
            <p class="picker-hint">Only classes available to this character are shown (exclusive classes hidden). Base classes are hidden unless ticked. Growths are this unit's total per level in that class (base + class${(BY_NAME.get(name) || {}).growthMult === 2 ? ', class doubled by Expertise' : ''}).</p>
            ${shown.length ? `<table class="pick-table cls-table">
                <thead><tr><th>Class</th><th>Weapons</th><th>Lv5 Skill (name — effect)</th><th></th></tr></thead>
                <tbody>${rows}</tbody>
            </table>` : `<p class="table-empty">${pickerFilter.showBase ? 'No classes use that weapon.' : 'Only base classes use that weapon — tick “Base classes” to show them.'}</p>`}
            ${a.cls ? `<button type="button" class="link-btn" data-pick="cls" data-name="${escapeHtml(name)}" data-value="">Reset to base class (${escapeHtml(BY_NAME.get(name).cls)})</button>` : ''}`;
    }

    /** Emblems filtered by the weapon types they support. */
    /** Who currently holds each Emblem, in roster order. Several characters
     *  may share one during planning, so this is a list. */
    function emblemHolders() {
        const map = new Map();
        for (const name of ALL_NAMES) {
            const em = assigned(name).emblem;
            if (!em) continue;
            if (!map.has(em)) map.set(em, []);
            map.get(em).push(name);
        }
        return map;
    }

    function renderEmblemPicker(name, a) {
        // Emblems this plan allows. DLC Emblems drop out when their switch is
        // off, except one that is already assigned — that stays so it can be
        // cleared (it renders dimmed and says so on the tag's tooltip).
        const allowed = EMBLEMS.filter(em => emblemEnabled(em.name) || em.name === a.emblem);
        const weapons = WEAPON_ORDER.filter(w => allowed.some(em => (em.weapons || []).includes(w)));
        if (pickerFilter.weapon && !weapons.includes(pickerFilter.weapon)) pickerFilter.weapon = null;
        const visible = allowed.filter(em => !pickerFilter.weapon || (em.weapons || []).includes(pickerFilter.weapon));
        const holders = emblemHolders();

        const blocks = visible.map(em => {
            const selected = em.name === a.emblem;
            const types = (em.weapons || []).map(w => `<span class="wtag">${escapeHtml(w)}</span>`).join('');
            const btn = `<button type="button" class="link-btn${selected ? ' on' : ''}" data-pick="emblem" data-name="${escapeHtml(name)}" data-value="${escapeHtml(em.name)}">${selected ? 'Clear' : 'Assign'}</button>`;
            const other = emblemOtherSkills(em);
            const otherChips = other.map(s => `<span class="ochip" title="${escapeHtml(s.desc)}">${escapeHtml(s.name)}</span>`).join('');
            // Everyone but the character being edited — their own state is the button.
            const heldBy = (holders.get(em.name) || []).filter(n => n !== name);
            const holderPills = heldBy.length
                ? `<div class="holder-row"><span class="holder-label">In use</span>${heldBy.map(n => {
                    const onRoster = Boolean(state.marks[n]);
                    return `<span class="holder${onRoster ? ' on-roster' : ''}" title="${escapeHtml(n)}${onRoster ? ' (in your roster)' : ' (marked, not in roster)'}">${avatarHtml(n, 'xs')}${escapeHtml(n)}</span>`;
                }).join('')}</div>`
                : '';
            return `<div class="emblem-option${selected ? ' selected' : ''}${em.dlc && !state.dlcEmblemsEnabled ? ' dlc-off' : ''}">
                <div class="emblem-option-head">
                    <div class="emblem-title">
                        <span class="emblem-name">${escapeHtml(em.name)}</span>
                        ${em.dlc ? dlcTagHtml() : ''}
                        <span class="emblem-types">${types}</span>
                    </div>
                    ${btn}
                </div>
                ${holderPills}
                <div class="emblem-sect">
                    <div class="emblem-sect-label">Engage Attack</div>
                    <div class="emblem-grid">${engageGrid(emblemEngageAttacks(em), false)}</div>
                </div>
                <div class="emblem-sect">
                    <div class="emblem-sect-label">Engage Weapons</div>
                    <div class="emblem-grid">${engageGrid(emblemEngageWeapons(em), true)}</div>
                </div>
                ${other.length ? `<div class="emblem-other"><span class="emblem-other-label">Other</span>${otherChips}</div>` : ''}
            </div>`;
        }).join('');

        el.pickerBody.innerHTML = `
            <div class="filter-bar">${filterChips(weapons, pickerFilter.weapon)}
                <span class="filter-count">${visible.length} emblems</span>
            </div>
            ${visible.length ? `<div class="emblem-options">${blocks}</div>` : '<p class="table-empty">No Emblems support that weapon.</p>'}`;
    }

    function renderSkillPicker(name, a) {
        const emblemsWithSkills = [...new Set(INHERITABLE_LIST
            .filter(s => emblemEnabled(s.emblem))
            .map(s => s.emblem))]
            .sort((x, y) => x.localeCompare(y));
        const options = ['<option value="">All Emblems</option>']
            .concat(emblemsWithSkills.map(e => `<option value="${escapeHtml(e)}"${pickerFilter.emblem === e ? ' selected' : ''}>${escapeHtml(e)}</option>`))
            .join('');
        // Only offer kinds that actually occur ("Other" disappears when empty).
        const kinds = SKILL_KINDS.filter(([k]) => INHERITABLE_LIST.some(s => s.kind === k));

        el.pickerBody.innerHTML = `
            <div class="filter-bar">
                <input type="search" id="skill-search" class="filter-input" placeholder="Search skills…" value="${escapeHtml(pickerFilter.query)}" autocomplete="off">
                <select id="skill-emblem" class="filter-select">${options}</select>
                <span class="filter-count" id="pick-count"></span>
            </div>
            <div class="filter-bar kinds">${filterChips(kinds, pickerFilter.kind, 'kind')}</div>
            <p class="picker-hint">Up to ${INHERIT_MAX} inherited skills. ${(a.skills || []).length}/${INHERIT_MAX} chosen.</p>
            <div id="pick-pinned"></div>
            <div id="pick-rows"></div>`;

        const search = el.pickerBody.querySelector('#skill-search');
        search.addEventListener('input', () => {
            pickerFilter.query = search.value;
            renderSkillRows(name);
        });
        const select = el.pickerBody.querySelector('#skill-emblem');
        select.addEventListener('change', () => {
            pickerFilter.emblem = select.value || null;
            renderSkillRows(name);
        });
        renderSkillRows(name);
    }

    /** Chosen skills, pinned above the table so a swap is one tap away. */
    function renderSkillPinned(name) {
        const box = el.pickerBody.querySelector('#pick-pinned');
        if (!box) return;
        const chosen = assigned(name).skills || [];
        if (!chosen.length) {
            box.innerHTML = '';
            return;
        }
        const items = chosen.map(skillName => {
            const s = INHERITABLE.get(skillName) || {};
            const meta = [
                s.emblem && (s.bond != null ? `${s.emblem}, ${s.bond}` : s.emblem),
                s.sp != null ? `${s.sp} SP` : null,
            ].filter(Boolean).join(' · ');
            return `<li class="pinned-item">
                <span class="pinned-name">${escapeHtml(skillName)}</span>
                <span class="pinned-meta">${escapeHtml(meta)}</span>
                <button type="button" class="link-btn" data-pick="skill" data-name="${escapeHtml(name)}" data-value="${escapeHtml(skillName)}">Remove</button>
            </li>`;
        }).join('');
        box.innerHTML = `<div class="pinned-card">
            <div class="pinned-head"><span>Chosen</span><span class="pinned-count">${chosen.length}/${INHERIT_MAX}</span></div>
            <ul class="pinned-list">${items}</ul>
        </div>`;
    }

    /** Body rows for the inherited-skill table, after search + Emblem filter. */
    function renderSkillRows(name) {
        renderSkillPinned(name);
        const container = el.pickerBody.querySelector('#pick-rows');
        if (!container) return;
        const current = new Set(assigned(name).skills || []);
        const q = pickerFilter.query.trim().toLowerCase();
        const list = INHERITABLE_LIST.filter(s => {
            if (!emblemEnabled(s.emblem)) return false;
            if (pickerFilter.kind && s.kind !== pickerFilter.kind) return false;
            if (pickerFilter.emblem && s.emblem !== pickerFilter.emblem) return false;
            if (q && !s.name.toLowerCase().includes(q) && !(s.desc || '').toLowerCase().includes(q)) return false;
            return true;
        });

        const rows = list.map(s => {
            const selected = current.has(s.name);
            const full = current.size >= INHERIT_MAX && !selected;
            const rank = s.bond != null ? `${escapeHtml(s.emblem)}, ${s.bond}` : escapeHtml(s.emblem);
            return `<tr${selected ? ' class="selected-row"' : ''}><td>${escapeHtml(s.name)}</td><td class="nowrap">${rank}</td><td>${s.sp}</td><td>${escapeHtml(s.desc)}</td><td><button type="button" class="link-btn"${full ? ' disabled' : ''} data-pick="skill" data-name="${escapeHtml(name)}" data-value="${escapeHtml(s.name)}">${selected ? 'Remove' : 'Inherit'}</button></td></tr>`;
        }).join('');

        container.innerHTML = list.length
            ? `<table class="pick-table skills-table">
                <thead><tr><th>Skill</th><th>Emblem</th><th>SP</th><th>Description</th><th></th></tr></thead>
                <tbody>${rows}</tbody></table>`
            : '<p class="table-empty">No skills match the current filter.</p>';

        const count = el.pickerBody.querySelector('#pick-count');
        if (count) count.textContent = `${list.length} skill${list.length === 1 ? '' : 's'}`;
    }

    function applyMarkInput(input) {
        const { name, mark } = input.dataset;
        if (input.checked) {
            state.marks[name] = mark; // replaces the other box on re-render
        } else if (state.marks[name] === mark) {
            delete state.marks[name];
        }
        saveState();
        renderAll();
        // The roster dialog shows both boxes, so redraw it in place.
        if (el.pickerDialog.open && el.pickerDialog.dataset.kind === 'roster') {
            const top = el.pickerBody.scrollTop;
            openRosterDialog();
            el.pickerBody.scrollTop = top;
        }
    }

    // ---- "Add Characters" dialog ------------------------------------------
    /** Flat list of every character: base class, exclusive classes, personal
     *  skill, and the same Essential/Provisional tri-state as the support
     *  picker. Availability is shown but never blocks marking. */
    function openRosterDialog() {
        const names = universeNames().sort((a, b) => ORDER.get(a) - ORDER.get(b));
        const rows = names.map(name => {
            const c = BY_NAME.get(name);
            const mark = state.marks[name] || '';
            const available = isAvailable(c);
            const rowClasses = [
                available ? '' : 'unavailable',
                mark === 'essential' ? 'marked-e' : mark === 'provisional' ? 'marked-p' : '',
            ].filter(Boolean).join(' ');
            const rowClass = rowClasses ? ` class="${rowClasses}"` : '';
            const badge = available ? '' : `<span class="badge">${escapeHtml(availabilityText(c).replace(/^Not yet — /, ''))}</span>`;
            const box = (kind, chip, label) => `<label class="mark-box" title="${label}"><input type="checkbox" data-action="mark" data-name="${escapeHtml(name)}" data-mark="${kind}"${mark === kind ? ' checked' : ''}><span class="chip ${chip}">${chip.toUpperCase()}</span></label>`;
            // Under the name: exclusive classes when they have any, else the base class.
            const classesLine = (c.exclusive || []).length ? c.exclusive.join(', ') : c.cls;
            const skillLine = c.personal
                ? `<span class="skill-name">${escapeHtml(c.personal)}</span>${c.personalDesc ? `<span class="skill-desc"> — ${escapeHtml(c.personalDesc)}</span>` : ''}`
                : '<span class="tbd">—</span>';
            return `<tr${rowClass}>
                <td class="name-col">
                    <div class="roster-name">${avatarHtml(name, 'sm')}<span class="roster-name-text">${escapeHtml(name)}</span>${c.dlc ? dlcTagHtml() : ''}${badge}</div>
                    <div class="roster-class">${escapeHtml(classesLine)}</div>
                </td>
                <td class="skill-col">${skillLine}</td>
                <td class="mark-col">${box('essential', 'e', 'Essential')}${box('provisional', 'p', 'Provisional')}</td>
            </tr>`;
        }).join('');

        el.pickerTitle.textContent = 'Add Characters';
        el.pickerBody.innerHTML = `
            <p class="picker-hint">Tick <b>E</b> for Essential or <b>P</b> for Provisional; tick again to clear. Unavailable characters can still be planned for.</p>
            <table class="pick-table roster-table">
                <thead><tr><th>Name</th><th>Personal Skill</th><th>Status</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>`;
        el.pickerDialog.dataset.kind = 'roster';
        el.pickerDialog.dataset.name = '';
        if (!el.pickerDialog.open) el.pickerDialog.showModal();
        el.pickerBody.scrollTop = 0;
    }

    function openPicker(kind, name) {
        if (!BY_NAME.has(name)) return;
        const a = assigned(name);
        // A fresh open starts at the top with no filters; re-renders of the same
        // picker keep both the filters and the scroll position.
        const fresh = !el.pickerDialog.open
            || el.pickerDialog.dataset.kind !== kind || el.pickerDialog.dataset.name !== name;
        if (fresh) resetPickerFilter();
        el.pickerTitle.textContent = kind === 'cls'
            ? `Class for ${name}`
            : kind === 'emblem'
                ? `Emblem for ${name}`
                : `Inherited Skills for ${name}`;

        if (kind === 'cls') renderClassPicker(name, a);
        else if (kind === 'emblem') renderEmblemPicker(name, a);
        else renderSkillPicker(name, a);

        el.pickerDialog.dataset.kind = kind;
        el.pickerDialog.dataset.name = name;
        if (!el.pickerDialog.open) el.pickerDialog.showModal();
        if (fresh) el.pickerBody.scrollTop = 0;
    }

    function applyPick(kind, name, value) {
        const a = { ...(state.assigns[name] || {}) };
        if (kind === 'cls') {
            if (value) a.cls = value; else delete a.cls;
        } else if (kind === 'emblem') {
            if (value && a.emblem !== value) a.emblem = value;
            else delete a.emblem;
        } else if (kind === 'skill') {
            const skills = new Set(a.skills || []);
            if (skills.has(value)) skills.delete(value);
            else if (skills.size < INHERIT_MAX) skills.add(value);
            a.skills = [...skills];
            if (!a.skills.length) delete a.skills;
        }
        if (Object.keys(a).length) state.assigns[name] = a;
        else delete state.assigns[name];
        saveState();
        renderAll();
        // Re-render the dialog content so selection state stays in sync.
        if (el.pickerDialog.open) openPicker(el.pickerDialog.dataset.kind, el.pickerDialog.dataset.name);
    }

    // ---- Modes ------------------------------------------------------------
    function setMode(next) {
        if (!MODES.includes(next) || next === mode) return;
        mode = next;
        syncMode();
    }

    function syncMode() {
        const picker = mode === 'picker';
        document.body.dataset.mode = mode;
        el.pickerLayout.hidden = !picker;
        el.compositionPanel.hidden = picker;
        el.pickerControls.hidden = !picker;
        el.addCharacters.hidden = picker;
        el.mode.innerHTML = picker ? '← Back' : MODE_LABEL;
        renderAll();
    }

    // ---- Controls ---------------------------------------------------------
    function syncControls() {
        el.chapter.value = state.chapter;
        el.para1.checked = state.paralogue1;
        el.para2.checked = state.paralogue2;
        el.showAll.checked = state.showAll;
        el.dlc.checked = state.dlcEnabled;
        el.dlcEmblems.checked = state.dlcEmblemsEnabled;
        el.sort.value = state.sort;

        const dim = state.showAll; // Show All overrides chapter/paralogue inputs
        el.chapter.disabled = dim;
        el.para1.disabled = dim;
        el.para2.disabled = dim;
        if (fields.chapter) fields.chapter.classList.toggle('muted', dim);
        if (fields.para1) fields.para1.classList.toggle('muted', dim);
        if (fields.para2) fields.para2.classList.toggle('muted', dim);

        // The gear is tinted whenever the plan is narrower than "everything",
        // so a filtered roster is visible without opening the menu.
        const storyNarrowed = !state.showAll
            && (state.chapter !== STORY_POINTS[0] || state.paralogue1 || state.paralogue2);
        const narrowed = storyNarrowed || !state.dlcEnabled || !state.dlcEmblemsEnabled;
        el.settings.classList.toggle('filtered', narrowed);
        el.settings.title = narrowed ? 'Availability — narrowed (open to review)' : 'Story progress, paralogues, DLC';
    }

    function populateChapters() {
        el.chapter.innerHTML = STORY_POINTS.map((chapter, i) => {
            const last = i === STORY_POINTS.length - 1;
            return `<option value="${escapeHtml(chapter)}">${escapeHtml(chapter)}${last ? '+' : ''}</option>`;
        }).join('');
    }

    function renderAll() {
        if (mode === 'composition') {
            renderComposition();
        } else {
            const ctx = buildContext();
            renderRoster(ctx);
            renderDetails(ctx);
        }
    }

    function sanitizeSelection() {
        if (!state.selected) return;
        const c = BY_NAME.get(state.selected);
        const ctx = buildContext();
        if (!c || !ctx.universe.has(state.selected) || !isAvailable(c)) {
            state.selected = null;
        }
    }

    // ---- Events -----------------------------------------------------------
    function selectName(name) {
        state.selected = name;
        saveState();
        updateSelectionClasses();
        renderDetails(buildContext());
    }

    function onTopBarChange() {
        const ctx = buildContext();
        if (state.selected) {
            const c = BY_NAME.get(state.selected);
            if (!c || !ctx.universe.has(state.selected) || !isAvailable(c)) {
                state.selected = null;
            }
        }
        saveState();
        syncControls();
        renderAll();
    }

    function resetAll() {
        if (!window.confirm('Reset all marks and settings?')) return;
        state = DEFAULT_STATE();
        try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
        syncControls();
        renderAll();
    }

    el.chapter.addEventListener('change', () => { state.chapter = el.chapter.value; onTopBarChange(); });
    el.para1.addEventListener('change', () => { state.paralogue1 = el.para1.checked; onTopBarChange(); });
    el.para2.addEventListener('change', () => { state.paralogue2 = el.para2.checked; onTopBarChange(); });
    el.showAll.addEventListener('change', () => { state.showAll = el.showAll.checked; onTopBarChange(); });
    el.dlc.addEventListener('change', () => { state.dlcEnabled = el.dlc.checked; onTopBarChange(); });
    el.dlcEmblems.addEventListener('change', () => { state.dlcEmblemsEnabled = el.dlcEmblems.checked; onTopBarChange(); });

    el.settings.addEventListener('click', () => {
        syncControls();
        if (!el.settingsDialog.open) el.settingsDialog.showModal();
    });
    el.settingsClose.addEventListener('click', () => el.settingsDialog.close());
    el.settingsDone.addEventListener('click', () => el.settingsDialog.close());
    el.settingsDialog.addEventListener('click', event => {
        // Click on the backdrop (outside the panel) closes, like the picker.
        if (event.target === el.settingsDialog) el.settingsDialog.close();
    });

    el.sort.addEventListener('change', () => {
        state.sort = el.sort.value;
        saveState();
        renderRoster(buildContext()); // sorting only reorders; selection stays
    });

    el.reset.addEventListener('click', resetAll);

    el.mode.addEventListener('click', () => setMode(mode === 'picker' ? 'composition' : 'picker'));
    el.addCharacters.addEventListener('click', openRosterDialog);

    // Tri-state boxes inside the "Add Characters" dialog.
    el.pickerDialog.addEventListener('change', event => {
        const input = event.target.closest('input[data-action="mark"]');
        if (input) applyMarkInput(input);
    });

    // Picker dialog events (class / emblem / skill assignment)
    el.pickerClose.addEventListener('click', () => el.pickerDialog.close());
    el.pickerDialog.addEventListener('click', event => {
        if (event.target === el.pickerDialog) el.pickerDialog.close(); // backdrop
    });
    el.pickerDialog.addEventListener('change', event => {
        if (!event.target.closest('#show-base')) return;
        pickerFilter.showBase = event.target.checked;
        openPicker('cls', el.pickerDialog.dataset.name);
    });
    el.pickerDialog.addEventListener('click', event => {
        const filterBtn = event.target.closest('[data-filter]');
        if (filterBtn) {
            pickerFilter[filterBtn.dataset.filter] = filterBtn.dataset.value || null;
            openPicker(el.pickerDialog.dataset.kind, el.pickerDialog.dataset.name);
            return;
        }
        const button = event.target.closest('[data-pick]');
        if (!button) return;
        applyPick(button.dataset.pick, button.dataset.name, button.dataset.value);
    });
    el.compositionPanel.addEventListener('click', event => {
        const emptyAction = event.target.closest('[data-empty-action]');
        if (emptyAction) {
            if (emptyAction.dataset.emptyAction === 'roster') openRosterDialog();
            else setMode('picker');
            return;
        }
        const button = event.target.closest('[data-assign]');
        if (!button) return;
        openPicker(button.dataset.assign, button.dataset.name);
    });

    el.list.addEventListener('click', event => {
        const button = event.target.closest('[data-action="select"]');
        if (button) selectName(button.dataset.name);
    });

    el.list.addEventListener('change', event => {
        const input = event.target.closest('input[data-action="mark"]');
        if (!input) return;
        applyMarkInput(input);
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && state.selected) {
            state.selected = null;
            saveState();
            updateSelectionClasses();
            renderDetails(buildContext());
        }
    });

    // ---- Debug hook (used by the agent screenshot tooling) ----------------
    window.FE_APP = {
        characters: CHARACTERS,
        classes: CLASSES,
        emblems: EMBLEMS,
        getState: () => ({ ...state, mode }),
        setState(patch) {
            Object.assign(state, patch);
            sanitizeSelection();
            saveState();
            syncControls();
            renderAll();
        },
        render() {
            syncControls();
            renderAll();
        },
        setMode(next) {
            setMode(next);
        },
        openAssign(kind, name) {
            openPicker(kind, name);
        },
        openRoster() {
            openRosterDialog();
        },
        isAvailable(name) {
            const c = BY_NAME.get(name);
            return Boolean(c) && isAvailable(c);
        },
    };

    // ---- Init -------------------------------------------------------------
    populateChapters();
    loadState();
    sanitizeSelection();
    syncControls();
    syncMode();
})();