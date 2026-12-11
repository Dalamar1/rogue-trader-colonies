export const MODULE_ID = "rogue-trader-colonies";
export const TAB_ID = "rtcolonies";
export const TITLE = "Колонии Вольного торговца";
export const SETTINGS_KEY = "registry";
export const MAX_SLOTS = 100;

export const WORLD_TYPES = [
  "Аграрный мир", "Индустриальный мир", "Мир-улей", "Горнодобывающий мир",
  "Мир-крепость", "Пограничный мир", "Ледяной мир", "Океанический мир"
];

export const STATS = [
  { key: "efficiency", label: "Эффективность", icon: "fa-gear" },
  { key: "morale", label: "Довольство", icon: "fa-people-group" },
  { key: "security", label: "Безопасность", icon: "fa-shield-halved" }
];

// For each supplied image, record the bounds of the planet's disk in source pixels.
// The same crop is used in the registry, in the sidebar and in the art picker.
const PLANET_IMAGES = [
  ["hive", "Городские огни", 1200, 1200, 599, 599, 1108],
  ["cloud", "Облачный мир", 769, 763, 384, 380, 655],
  ["stone", "Каменистый мир", 1096, 1024, 551, 505, 952],
  ["turquoise", "Бирюзовый мир", 1024, 1024, 513, 507, 738],
  ["mist", "Изумрудная дымка", 450, 448, 231, 217, 359],
  ["desert", "Красная пустыня", 548, 481, 280, 241, 349],
  ["volcanic", "Вулканический мир", 1047, 1049, 524, 519, 997]
];

export const PLANET_ART = PLANET_IMAGES.map(([id, label, width, height, x, y, diameter]) => ({
  id, label,
  path: `modules/${MODULE_ID}/assets/planets/${id}.png`,
  crop: {
    width: `${100 * width / diameter}%`,
    height: `${100 * height / diameter}%`,
    left: `${50 - 100 * x / diameter}%`,
    top: `${50 - 100 * y / diameter}%`
  }
}));
export const DEFAULT_ART = "stone";

export const PROJECT_STATUS = {
  planned: { label: "Запланирован", icon: "fa-clock" },
  building: { label: "Строится", icon: "fa-hammer" },
  complete: { label: "Завершён", icon: "fa-circle-check" },
  excluded: { label: "Исключён", icon: "fa-ban" }
};

export const PROJECT_KINDS = {
  general: { label: "Объект", icon: "fa-cubes" },
  transport: { label: "Логистика", icon: "fa-satellite-dish" },
  industry: { label: "Промышленность", icon: "fa-industry" },
  supplies: { label: "Снабжение", icon: "fa-seedling" },
  fort: { label: "Оборона", icon: "fa-shield-halved" },
  research: { label: "Исследования", icon: "fa-flask" },
  civic: { label: "Инфраструктура", icon: "fa-building-columns" }
};

export const PROJECT_PRESETS = {
  port: { kind: "transport", name: "Орбитальный порт", description: "Причальные узлы для грузовых судов и перегрузки припасов." },
  foundry: { kind: "industry", name: "Литейный комплекс", description: "Цеха переработки руды и выпуска деталей для колонии." },
  farms: { kind: "supplies", name: "Тепличные купола", description: "Изолированные аграрные секции с собственным водооборотом." },
  watch: { kind: "fort", name: "Дозорная станция", description: "Пост наблюдения и связи на дальней границе поселения." },
  lab: { kind: "research", name: "Геологическая лаборатория", description: "Лаборатория для разведки месторождений и анализа пород." },
  hub: { kind: "civic", name: "Узел снабжения", description: "Центральный склад и распределительный пункт колонии." }
};

export function newColony() {
  return {
    name: "", type: "Пограничный мир", art: DEFAULT_ART, artPath: "", capacity: 6,
    efficiency: 0, morale: 0, security: 0, description: "", traits: "", events: "", projects: []
  };
}

export function newProject(slot = null) {
  return { name: "", kind: "general", status: "planned", slot, description: "", costs: "", benefits: "" };
}

export class InputError extends Error {}

export function canManage() {
  return game.user?.role === CONST.USER_ROLES.GAMEMASTER;
}

export function readRegistry() {
  return structuredClone(game.settings.get(MODULE_ID, SETTINGS_KEY));
}

let pendingWrite = Promise.resolve();

export function writeRegistry(change) {
  const write = pendingWrite.then(async () => {
    if (!canManage()) throw new InputError("Изменять колонии может только мастер.");
    const registry = readRegistry();
    const result = change(registry.colonies);
    await game.settings.set(MODULE_ID, SETTINGS_KEY, registry);
    return result;
  });
  pendingWrite = write.catch(() => {});
  return write;
}

export function requiredEntry(entries, id) {
  const entry = entries.find(item => item.id === id);
  if (!entry) throw new InputError("Эта запись уже удалена.");
  return entry;
}

export function updateFields(entry, original, changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (value === original[key]) continue;
    if (entry[key] !== original[key] && entry[key] !== value) {
      throw new InputError("Запись уже изменена другим мастером. Закройте форму и откройте её заново.");
    }
    entry[key] = value;
  }
}

export function assertFreeSlot(colony, slot, projectId) {
  if (slot === null) return;
  if (!Number.isInteger(slot) || slot < 1 || slot > colony.capacity) {
    throw new InputError("Этот слот больше не доступен.");
  }
  if (colony.projects.some(project => project.slot === slot && project.id !== projectId)) {
    throw new InputError("Этот слот уже занят.");
  }
}

export function cleanArtPath(value) {
  const path = String(value ?? "").trim();
  if (!path) return "";
  if (/^[\w+.-]+:|^[/\\]{2}|[\\\u0000-\u001f]/u.test(path)) {
    try {
      const url = new URL(path);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch { /* Report invalid paths as a form error below. */ }
    throw new InputError("Укажите путь в Foundry или ссылку на изображение по HTTP(S).");
  }
  return path;
}

export function artContext(colony) {
  const fallback = PLANET_ART.find(art => art.id === DEFAULT_ART);
  let customPath = "";
  if (colony.art === "custom") {
    try { customPath = cleanArtPath(colony.artPath); }
    catch { /* A missing or invalid image should still leave the colony view usable. */ }
  }
  const preset = PLANET_ART.find(art => art.id === colony.art) ?? fallback;
  const path = customPath || preset.path;
  const prefix = foundry.utils.getRoute("");
  const url = /^https?:/i.test(path) || path.startsWith(prefix) ? path : foundry.utils.getRoute(path);
  return { url, crop: customPath ? null : preset.crop };
}
