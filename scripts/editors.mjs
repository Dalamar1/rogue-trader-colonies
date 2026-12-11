import {
  MODULE_ID, MAX_SLOTS, WORLD_TYPES, PLANET_ART, STATS, PROJECT_KINDS, PROJECT_PRESETS, PROJECT_STATUS,
  InputError, artContext, assertFreeSlot, canManage, cleanArtPath, newColony, newProject, requiredEntry,
  updateFields, writeRegistry
} from "./data.mjs";

const { DialogV2 } = foundry.applications.api;
const { loadTemplates, renderTemplate } = foundry.applications.handlebars;
export const TEMPLATE = `modules/${MODULE_ID}/templates`;
export const PLANET_PARTIAL = `${TEMPLATE}/planet.hbs`;

let activeEditor;

export function reportError(error) {
  if (error instanceof InputError) ui.notifications.warn(error.message);
  else {
    console.error(`${MODULE_ID} |`, error);
    ui.notifications.error("Не удалось выполнить действие с реестром колоний.");
  }
}

async function openEditor(template, { title, context, bind, save, saveLabel = "Сохранить", buttons = [] }) {
  if (!canManage()) return;
  await loadTemplates([PLANET_PARTIAL]);
  const content = document.createElement("div");
  content.innerHTML = await renderTemplate(`${TEMPLATE}/${template}.hbs`, context);
  if (activeEditor) {
    activeEditor.bringToFront();
    return;
  }

  const dialog = activeEditor = new DialogV2({
    id: `${MODULE_ID}-editor`,
    classes: ["rtc-editor"],
    position: { width: Math.min(650, window.innerWidth - 24) },
    window: { title },
    content,
    modal: false,
    form: { closeOnSubmit: false },
    buttons: [
      {
        action: "save", label: saveLabel, icon: "fa-solid fa-check", default: true,
        callback: async (_event, button, app) => {
          if (!button.form.reportValidity()) return;
          try {
            await save(new FormData(button.form));
            await app.close({ submitted: true });
          } catch (error) { reportError(error); }
        }
      },
      ...buttons,
      { action: "cancel", label: "Отмена", callback: (_event, _button, app) => app.close() }
    ]
  });

  dialog.addEventListener("close", () => { activeEditor = undefined; }, { once: true });
  if (bind) dialog.addEventListener("render", () => bind(dialog.element.querySelector("form"), dialog), { once: true });
  try { await dialog.render({ force: true }); }
  catch (error) {
    activeEditor = undefined;
    throw error;
  }
}

function field(data, key) {
  return String(data.get(key) ?? "").trim();
}

function requiredText(data, key, label) {
  const text = field(data, key);
  if (!text) throw new InputError(`Заполните поле «${label}».`);
  return text;
}

function numberField(data, key, label) {
  const value = Number(requiredText(data, key, label));
  if (!Number.isFinite(value)) throw new InputError(`Укажите число в поле «${label}».`);
  return value;
}

function bindColonyForm(form, dialog) {
  const type = form.elements.type;
  const customType = form.elements.customType;
  const artPath = form.elements.artPath;
  const artOptions = form.querySelector("[data-custom-art-options]");
  const showCustomType = () => {
    const custom = type.value === "custom";
    customType.closest("label").hidden = !custom;
    customType.required = custom;
  };
  const showCustomArt = () => {
    const custom = form.elements.art.value === "custom";
    artOptions.hidden = !custom;
    artPath.required = custom;
  };
  type.addEventListener("change", showCustomType);
  form.querySelectorAll('[name="art"]').forEach(radio => radio.addEventListener("change", showCustomArt));
  showCustomType();
  showCustomArt();

  let picker;
  form.querySelector("[data-pick-art]").addEventListener("click", async () => {
    if (!canManage()) return;
    if (picker?.rendered) {
      picker.bringToFront();
      return;
    }
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    picker = new FilePicker({
      type: "image", current: artPath.value,
      callback: path => { artPath.value = path; }
    });
    try { await picker.render({ force: true }); }
    catch (error) { reportError(error); }
  });
  dialog.addEventListener("close", () => {
    if (picker?.rendered) void picker.close();
  }, { once: true });
}

export async function editColony(original, select) {
  const colony = original ?? newColony();
  const customType = !WORLD_TYPES.includes(colony.type);
  return openEditor("colony-editor", {
    title: original ? "Редактировать колонию" : "Новая колония",
    context: {
      colony, customType, maxSlots: MAX_SLOTS,
      worldTypes: WORLD_TYPES.map(label => ({ label, selected: colony.type === label })),
      stats: STATS.map(stat => ({ ...stat, value: colony[stat.key] })),
      artworks: PLANET_ART.map(art => ({ ...art, selected: art.id === colony.art, image: artContext({ art: art.id }) })),
      customArt: colony.art === "custom"
    },
    bind: bindColonyForm,
    save: async data => {
      const art = field(data, "art");
      const type = field(data, "type");
      const capacity = numberField(data, "capacity", "Число слотов");
      if (!Number.isInteger(capacity) || capacity < 0 || capacity > MAX_SLOTS) {
        throw new InputError(`Допустимо от 0 до ${MAX_SLOTS} слотов.`);
      }
      if (art !== "custom" && !PLANET_ART.some(preset => preset.id === art)) {
        throw new InputError("Выберите изображение планеты.");
      }
      const changes = {
        name: requiredText(data, "name", "Название"),
        type: type === "custom" ? requiredText(data, "customType", "Свой тип") : type,
        art,
        artPath: art === "custom" ? cleanArtPath(requiredText(data, "artPath", "Свой арт")) : "",
        description: field(data, "description"),
        traits: field(data, "traits"),
        events: field(data, "events"),
        capacity
      };
      for (const { key, label } of STATS) changes[key] = numberField(data, key, label);

      const id = await writeRegistry(colonies => {
        if (!original) {
          const id = foundry.utils.randomID();
          colonies.push({ ...colony, ...changes, id });
          return id;
        }
        const current = requiredEntry(colonies, original.id);
        updateFields(current, original, changes);
        for (const project of current.projects) {
          if (project.slot > current.capacity) project.slot = null;
        }
        return current.id;
      });
      await select(id);
    }
  });
}

export async function editProject(colony, original, slot, select) {
  const project = original ?? newProject(slot);
  const occupied = new Set(colony.projects.filter(entry => entry.id !== project.id).map(entry => entry.slot));
  const slots = [{ label: "Без слота", value: "", selected: project.slot === null }];
  for (let number = 1; number <= colony.capacity; number++) {
    if (!occupied.has(number)) slots.push({ label: `Слот ${number}`, value: number, selected: project.slot === number });
  }
  return openEditor("project-editor", {
    title: original ? "Редактировать проект" : "Новый проект",
    context: {
      project, slots,
      presets: !original && Object.entries(PROJECT_PRESETS).map(([id, preset]) => ({ id, label: preset.name })),
      kinds: Object.entries(PROJECT_KINDS).map(([id, kind]) => ({ id, label: kind.label, selected: id === project.kind })),
      statuses: Object.entries(PROJECT_STATUS).map(([id, status]) => ({ id, label: status.label, selected: id === project.status }))
    },
    bind: form => {
      form.elements.preset?.addEventListener("change", event => {
        const preset = PROJECT_PRESETS[event.currentTarget.value];
        if (!preset) return;
        form.elements.name.value = preset.name;
        form.elements.kind.value = preset.kind;
        form.elements.description.value = preset.description;
      });
    },
    save: async data => {
      const changes = {
        name: requiredText(data, "name", "Название"),
        kind: field(data, "kind"),
        status: field(data, "status"),
        slot: field(data, "slot") === "" ? null : numberField(data, "slot", "Слот"),
        description: field(data, "description"),
        costs: field(data, "costs"),
        benefits: field(data, "benefits")
      };
      if (!Object.hasOwn(PROJECT_KINDS, changes.kind) || !Object.hasOwn(PROJECT_STATUS, changes.status)) {
        throw new InputError("Выберите тип и статус проекта.");
      }

      const id = await writeRegistry(colonies => {
        const current = requiredEntry(colonies, colony.id);
        if (original) {
          const entry = requiredEntry(current.projects, project.id);
          updateFields(entry, project, changes);
          assertFreeSlot(current, entry.slot, entry.id);
          return entry.id;
        }
        assertFreeSlot(current, changes.slot);
        const id = foundry.utils.randomID();
        current.projects.push({ ...changes, id });
        return id;
      });
      await select(colony.id, id);
    }
  });
}

export async function chooseSlot(colony, slot, select) {
  const available = colony.projects.filter(project => project.slot === null);
  if (!available.length) return editProject(colony, null, slot, select);
  return openEditor("choose-slot", {
    title: `Слот ${slot}`,
    context: { available },
    saveLabel: "Назначить",
    save: async data => {
      const id = field(data, "project");
      await writeRegistry(colonies => {
        const current = requiredEntry(colonies, colony.id);
        const project = requiredEntry(current.projects, id);
        if (project.slot !== null) throw new InputError("Этот проект уже размещён в другом слоте.");
        assertFreeSlot(current, slot);
        project.slot = slot;
      });
      await select(colony.id, id);
    },
    buttons: [{
      action: "create", icon: "fa-solid fa-plus", label: "Новый проект",
      callback: async (_event, _button, app) => {
        await app.close();
        try { await editProject(colony, null, slot, select); }
        catch (error) { reportError(error); }
      }
    }]
  });
}

export async function confirmDelete(colony, project) {
  if (!canManage()) return false;
  const content = document.createElement("div");
  const question = document.createElement("p");
  question.textContent = project
    ? `Удалить проект «${project.name}»? Его слот освободится.`
    : `Удалить колонию «${colony.name}» вместе с её проектами и записями?`;
  content.append(question);
  const confirmed = await DialogV2.confirm({
    classes: ["rtc-editor"],
    window: { title: project ? "Удалить проект" : "Удалить колонию" },
    content,
    modal: true,
    yes: { label: "Удалить", icon: "fa-solid fa-trash-can" },
    no: { label: "Отмена" }
  });
  if (!confirmed) return false;
  await writeRegistry(colonies => {
    const current = requiredEntry(colonies, colony.id);
    const entries = project ? current.projects : colonies;
    const entry = project ? requiredEntry(entries, project.id) : current;
    entries.splice(entries.indexOf(entry), 1);
  });
  return true;
}
