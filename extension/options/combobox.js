/*
 * Accessible multi-select combobox for YAMNet class names.
 * Text input over a filtered listbox; ArrowUp/Down, Enter to toggle, Esc to close,
 * Backspace on an empty input removes the last chip.
 */
(function (root) {
  "use strict";

  let uid = 0;

  class SoundCombobox {
    /**
     * @param {HTMLElement} host
     * @param {{ classes:{index:number,name:string}[], popular:string[], selected:string[],
     *           onChange:(names:string[])=>void }} opts
     */
    constructor(host, { classes, popular, selected, onChange }) {
      this.classes = classes;
      this.known = new Set(classes.map((c) => c.name));
      this.popular = popular.filter((n) => this.known.has(n));
      this.selected = [...selected];
      this.onChange = onChange;
      this.active = -1;
      this.items = [];
      const id = `combo-${++uid}`;

      host.innerHTML = "";
      this.el = document.createElement("div");
      this.el.className = "combo";
      this.el.innerHTML = `
        <div class="chips" aria-live="polite"></div>
        <input type="text" role="combobox" aria-autocomplete="list" aria-expanded="false"
               aria-controls="${id}-list" placeholder="Type to search 521 sounds, e.g. bell" autocomplete="off">
        <ul role="listbox" id="${id}-list" aria-multiselectable="true" hidden></ul>`;
      host.appendChild(this.el);
      this.chips = this.el.querySelector(".chips");
      this.input = this.el.querySelector("input");
      this.list = this.el.querySelector("ul");
      this.listId = `${id}-list`;

      this.input.addEventListener("input", () => this.open());
      this.input.addEventListener("focus", () => this.open());
      this.input.addEventListener("keydown", (e) => this.onKey(e));
      this.input.addEventListener("blur", () => setTimeout(() => this.close(), 150));
      this.list.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus
      this.list.addEventListener("click", (e) => {
        const li = e.target.closest("[role=option]");
        if (li) this.toggle(li.dataset.name);
      });
      this.renderChips();
    }

    open() {
      this.renderList();
      this.list.hidden = false;
      this.input.setAttribute("aria-expanded", "true");
    }

    close() {
      this.list.hidden = true;
      this.input.setAttribute("aria-expanded", "false");
      this.input.removeAttribute("aria-activedescendant");
      this.active = -1;
    }

    onKey(e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (this.list.hidden) this.open();
        const n = this.items.length;
        if (!n) return;
        this.active = e.key === "ArrowDown" ? (this.active + 1) % n : (this.active - 1 + n) % n;
        this.highlight();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = this.items[this.active] || (this.items.length === 1 ? this.items[0] : null);
        if (item) this.toggle(item.dataset.name);
      } else if (e.key === "Escape") {
        if (!this.list.hidden) {
          e.preventDefault();
          this.close();
        }
      } else if (e.key === "Backspace" && this.input.value === "" && this.selected.length) {
        this.toggle(this.selected[this.selected.length - 1]);
      }
    }

    highlight() {
      this.items.forEach((li, i) => li.setAttribute("aria-selected", String(i === this.active)));
      const li = this.items[this.active];
      if (li) {
        this.input.setAttribute("aria-activedescendant", li.id);
        li.scrollIntoView({ block: "nearest" });
      }
    }

    toggle(name) {
      const i = this.selected.indexOf(name);
      if (i >= 0) this.selected.splice(i, 1);
      else this.selected.push(name);
      this.renderChips();
      if (!this.list.hidden) {
        const keep = this.active;
        this.renderList();
        this.active = Math.min(keep, this.items.length - 1);
        this.highlight();
      }
      this.onChange([...this.selected]);
    }

    renderChips() {
      this.chips.innerHTML = "";
      for (const name of this.selected) {
        const chip = document.createElement("span");
        chip.className = "chip" + (this.known.has(name) ? "" : " unknown");
        chip.textContent = name;
        if (!this.known.has(name)) chip.title = "Not a YAMNet class name; this sound is ignored";
        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "×";
        x.setAttribute("aria-label", `Remove ${name}`);
        x.addEventListener("click", () => this.toggle(name));
        chip.appendChild(x);
        this.chips.appendChild(chip);
      }
    }

    renderList() {
      const q = this.input.value.trim();
      const { searchClasses } = root.SoundSwap.classmap;
      const matches = searchClasses(this.classes, q);
      const groups = [];
      if (!q && this.popular.length) {
        groups.push(["Popular", this.popular]);
        const pop = new Set(this.popular);
        groups.push(["All sounds", matches.map((c) => c.name).filter((n) => !pop.has(n))]);
      } else {
        groups.push([null, matches.map((c) => c.name)]);
      }

      this.list.innerHTML = "";
      this.items = [];
      let k = 0;
      for (const [label, names] of groups) {
        if (label) {
          const g = document.createElement("li");
          g.className = "group";
          g.setAttribute("role", "presentation");
          g.textContent = label;
          this.list.appendChild(g);
        }
        for (const name of names) {
          const li = document.createElement("li");
          li.setAttribute("role", "option");
          li.id = `${this.listId}-${k++}`;
          li.dataset.name = name;
          li.textContent = name;
          const picked = this.selected.includes(name);
          li.classList.toggle("picked", picked);
          li.setAttribute("aria-checked", String(picked));
          li.setAttribute("aria-selected", "false");
          this.list.appendChild(li);
          this.items.push(li);
        }
      }
      if (!this.items.length) {
        const li = document.createElement("li");
        li.className = "group";
        li.setAttribute("role", "presentation");
        li.textContent = "No matching sounds";
        this.list.appendChild(li);
      }
      this.active = -1;
    }
  }

  root.SoundSwap = Object.assign(root.SoundSwap || {}, { SoundCombobox });
})(globalThis);
