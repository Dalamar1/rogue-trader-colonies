import {
  MODULE_ID, TAB_ID, TITLE, SETTINGS_KEY, DEFAULT_ART, PLANET_ART,
  STATS, PROJECT_KINDS, PROJECT_STATUS, artContext, canManage, readRegistry
} from "./data.mjs";
import {
  TEMPLATE, PLANET_PARTIAL, chooseSlot, confirmDelete, editColony, editProject, reportError
} from "./editors.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { AbstractSidebarTab } = foundry.applications.sidebar;
const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 20 });
const SLOT_PARTIAL = `${TEMPLATE}/slot.hbs`;
const ORBIT_SLOTS = 8;

function colonyItem(colony, activeId) {
  return {
    id: colony.id,
    name: colony.name,
    type: colony.type,
    planet: artContext(colony),
    active: activeId === colony.id
  };
}

function projectItem(project, activeId) {
  return {
    ...project,
    kindLabel: PROJECT_KINDS[project.kind].label,
    icon: PROJECT_KINDS[project.kind].icon,
    statusLabel: PROJECT_STATUS[project.status].label,
    statusIcon: PROJECT_STATUS[project.status].icon,
    hasTallies: Boolean(project.costs || project.benefits),
    active: activeId === project.id
  };
}

function recoverCustomArt(element) {
  const fallback = PLANET_ART.find(art => art.id === DEFAULT_ART);
  for (const image of element.querySelectorAll("img[data-custom-planet]")) {
    const recover = () => {
      for (const [key, value] of Object.entries(fallback.crop)) {
        image.parentElement.style.setProperty(`--art-${key}`, value);
      }
      image.src = foundry.utils.getRoute(fallback.path);
    };
    if (image.complete && !image.naturalWidth) recover();
    else image.addEventListener("error", recover, { once: true });
  }
}

let registerWindow;

async function openRegister(id) {
  registerWindow ??= new ColonyRegister({
    position: { width: Math.min(window.innerWidth - 24, 1140), height: Math.min(window.innerHeight - 36, 790) }
  });
  if (id) await registerWindow.selectColony(id);
  else await registerWindow.render({ force: true });
  if (registerWindow.minimized) await registerWindow.maximize();
  registerWindow.bringToFront();
  return registerWindow;
}

class ColonySidebar extends HandlebarsApplicationMixin(AbstractSidebarTab) {
  static tabName = TAB_ID;

  static DEFAULT_OPTIONS = {
    id: TAB_ID,
    classes: ["rtc-sidebar"],
    window: { title: "Колонии" },
    actions: {
      openRegister: () => openRegister().catch(reportError),
      openColony: (_event, target) => openRegister(target.dataset.id).catch(reportError),
      newColony: async () => {
        try {
          const register = await openRegister();
          await register.addColony();
        } catch (error) { reportError(error); }
      }
    }
  };

  static PARTS = {
    contents: { template: `${TEMPLATE}/sidebar.hbs`, templates: [PLANET_PARTIAL], scrollable: [".rtc-side-list"] }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.canManage = canManage();
    context.colonies = readRegistry().colonies.map(colony => colonyItem(colony));
    return context;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    recoverCustomArt(this.element);
  }

  renderPopout() {
    return openRegister();
  }
}

class ColonyRegister extends HandlebarsApplicationMixin(ApplicationV2) {
  #colonyId;
  #projectId;
  #view = "overview";

  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-register`,
    classes: ["rtc-window"],
    window: { title: TITLE, icon: "fa-solid fa-globe", resizable: true },
    actions: {
      selectColony: function (_event, target) { return this.selectColony(target.dataset.id).catch(reportError); },
      showOverview: function () { return this.#showView("overview").catch(reportError); },
      showProjects: function () { return this.#showView("projects").catch(reportError); },
      selectProject: function (_event, target) { return this.#selectProject(this.#colonyId, target.dataset.id).catch(reportError); },
      newColony: function () { return this.addColony().catch(reportError); },
      editColony: function () { return this.#editColony().catch(reportError); },
      deleteColony: function () { return this.#deleteEntry().catch(reportError); },
      newProject: function () { return this.#editProject().catch(reportError); },
      editProject: function () { return this.#editProject(this.#projectId).catch(reportError); },
      deleteProject: function () { return this.#deleteEntry(this.#projectId).catch(reportError); },
      chooseSlot: function (_event, target) { return this.#chooseSlot(Number(target.dataset.slot)).catch(reportError); }
    }
  };

  static PARTS = {
    contents: {
      template: `${TEMPLATE}/register.hbs`, templates: [PLANET_PARTIAL, SLOT_PARTIAL], scrollable: [".rtc-rail-list", ".rtc-main"]
    }
  };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const { colonies } = readRegistry();
    const colony = colonies.find(entry => entry.id === this.#colonyId) ?? colonies[0];
    context.canManage = canManage();
    context.colonies = colonies.map(entry => colonyItem(entry, colony?.id));
    if (!colony) return context;

    this.#colonyId = colony.id;
    const selected = colony.projects.find(project => project.id === this.#projectId) ?? colony.projects[0];
    this.#projectId = selected?.id;
    const projects = colony.projects.map(project => projectItem(project, selected?.id));
    const occupied = new Map(projects.filter(project => project.slot !== null).map(project => [project.slot, project]));
    const slots = Array.from({ length: colony.capacity }, (_, i) => ({ number: i + 1, project: occupied.get(i + 1) }));
    const orbitMidpoint = Math.ceil(Math.min(ORBIT_SLOTS, slots.length) / 2);

    Object.assign(context, {
      colony,
      planet: artContext(colony),
      isOverview: this.#view === "overview",
      metrics: STATS.map(({ key, label, icon }) => ({ label, icon, value: numberFormat.format(colony[key]) })),
      occupied: occupied.size,
      leftSlots: slots.slice(0, orbitMidpoint),
      rightSlots: slots.slice(orbitMidpoint, ORBIT_SLOTS),
      extraSlots: slots.slice(ORBIT_SLOTS),
      projects,
      project: projects.find(entry => entry.active)
    });
    return context;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    recoverCustomArt(this.element);
  }

  async selectColony(id) {
    this.#colonyId = id;
    this.#projectId = undefined;
    await this.#showView("overview");
  }

  async #showView(view) {
    this.#view = view;
    const scroller = this.element?.querySelector(".rtc-main");
    if (scroller) scroller.scrollTop = 0;
    await this.render({ force: true });
  }

  async #selectProject(colonyId, projectId) {
    this.#colonyId = colonyId;
    this.#projectId = projectId;
    await this.#showView("projects");
  }

  #currentColony() {
    return readRegistry().colonies.find(colony => colony.id === this.#colonyId);
  }

  async addColony() {
    if (!canManage()) return;
    await editColony(undefined, id => this.selectColony(id));
  }

  async #editColony() {
    if (!canManage()) return;
    const colony = this.#currentColony();
    if (colony) await editColony(colony, () => this.render());
  }

  async #editProject(id) {
    if (!canManage()) return;
    const colony = this.#currentColony();
    if (!colony) return;
    const project = colony.projects.find(entry => entry.id === id);
    if (!id || project) await editProject(colony, project, null, (colonyId, projectId) => this.#selectProject(colonyId, projectId));
  }

  async #chooseSlot(number) {
    if (!canManage()) return;
    const colony = this.#currentColony();
    if (!colony || !Number.isInteger(number) || number < 1 || number > colony.capacity) return;
    const occupied = colony.projects.find(project => project.slot === number);
    if (occupied) await this.#selectProject(colony.id, occupied.id);
    else await chooseSlot(colony, number, (colonyId, projectId) => this.#selectProject(colonyId, projectId));
  }

  async #deleteEntry(projectId) {
    if (!canManage()) return;
    const colony = this.#currentColony();
    if (!colony) return;
    const project = colony.projects.find(entry => entry.id === projectId);
    if (projectId && !project) return;
    if (!await confirmDelete(colony, project)) return;
    this.#projectId = undefined;
    if (project) await this.render();
    else await this.selectColony(undefined);
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTINGS_KEY, {
    name: TITLE, scope: "world", config: false, type: Object, default: { colonies: [] },
    onChange: () => {
      if (ui[TAB_ID]?.rendered) void ui[TAB_ID].render().catch(reportError);
      if (registerWindow?.rendered) void registerWindow.render().catch(reportError);
    }
  });
});

Hooks.once("setup", () => {
  CONFIG.ui[TAB_ID] = ColonySidebar;
  CONFIG.ui.sidebar.TABS[TAB_ID] = { tooltip: "Колонии", icon: "fa-solid fa-globe" };
});
