// Centralized constants. Loaded before db.js so the Supabase client can pick
// up the credentials, and before any page script that needs paging or live-
// game persistence keys.

// ── SUPABASE ─────────────────────────────────────────────────────────────────
const SUPABASE_URL      = 'https://qmeqdrzgsyiacwxjpdjk.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFtZXFkcnpnc3lpYWN3eGpwZGprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY4NzY3MDIsImV4cCI6MjA5MjQ1MjcwMn0.600_RzDrvlimAXLxNZrnzR1ieymPPwxavdkdM4h3wpU';

// ── VERSION ──────────────────────────────────────────────────────────────────
// The deploy's version, stamped by the Pages workflow (.github/stamp.py) on the
// published copy, as it stamps every page's scripts and stylesheet: the data
// files carry it too (db.js), so a browser never mixes two releases.
const ASSET_VERSION = 'dev';

// ── PAGINATION ───────────────────────────────────────────────────────────────
// game-log and player profile both list game cards in batches of this size.
const PAGE_SIZE = 20;

// ── BETA ─────────────────────────────────────────────────────────────────────
// The beta (IS_BETA, lang.js) shares the browser's storage with the site: its
// game in progress and its New Game draft are kept under keys of their own.
const STORAGE_SCOPE = IS_BETA ? '_beta' : '';

// ── LIVE GAME PERSISTENCE ────────────────────────────────────────────────────
// Key under which an in-progress recorded game is parked in localStorage,
// and how long a snapshot stays valid before we discard it as stale.
const LIVE_GAME_KEY        = 'divilytics_live_game' + STORAGE_SCOPE;
const LIVE_GAME_MAX_AGE_MS = 48 * 60 * 60 * 1000;   // 48h: a paused game since its last save, a running one since it started

// ── STATIC DATA ──────────────────────────────────────────────────────────────
const DATA_OBJECTIVES_URL    = 'asset/data/objectives.json';
const DATA_FAQ_URL           = 'asset/data/faq.json';
// English F.A.Q.: MetaCross's All Cards' Unofficial Errata and Clarifications,
// generated from its PDF by parse_errata.py (DiVilytics-Sync). Never edit by hand.
const DATA_ERRATA_URL        = 'asset/data/errata.json';
const DATA_TOURNAMENT_HELP_URL = 'asset/data/tournament-help.json';   // Tournament options (the ⓘ sheet)
// What's new: the beta keeps its own (changelog.beta.json, .beta.it.json), the
// release's written on main and the beta's on solo, so merges never meet.
const DATA_CHANGELOG_URL     = IS_BETA ? 'asset/data/changelog.beta.json' : 'asset/data/changelog.json';
const DATA_GUIDES_URL        = 'asset/data/villain-guides.json';
const DATA_DECKS_URL         = 'asset/data/villain-decks.json';
// Card names per language; English has no file (the deck data is English).
const DATA_CARD_NAMES_URL    = 'asset/data/card-names.{lang}.json';
const DATA_CARD_TEXTS_URL    = 'asset/data/card-texts.{lang}.json';
const DATA_BOX_INFO_URL      = 'asset/data/box-info.json';
// A character reprinted into another box (identical rules, not a [TAG]
// rework) without fragmenting its stats: name -> array of additional box
// names it also physically appears in, alongside its primary `characters.box`.
const DATA_CHARACTER_EXTRA_BOXES_URL = 'asset/data/character-extra-boxes.json';
