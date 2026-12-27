// PiggyPlan's page: the savings goal, the monthly income and expense entries, the plan.
// The page's own forms and the assistant (site-actions.js and site.js) call the same
// methods on App.page, so both follow one set of rules.

/**
 * Runs the PiggyPlan page and keeps its state in localStorage.
 *
 * One instance, App.page, exists per page. Its operations check their whole input first,
 * refuse by returning {ok: false, reason, field} and change nothing then. Focus moves and
 * form resets stay in the page's own handlers, so the assistant never moves focus or
 * erases what the visitor typed.
 */
export class App {
  /**
   * The storage key and the version of the stored shape. Bump VERSION when the shape
   * changes and drop old keys.
   */
  static STORE_KEY = "piggyplan.v1";
  static VERSION = 1;

  /**
   * Limits the page enforces on its fields. The actions module keeps its schema bounds
   * at least as loose, so the site's own message reaches the visitor.
   */
  static LIMITS = {
    labelMax: 60,
    amountMin: 1,
    amountMax: 100000000,
    entriesMax: 100,
    yearsAheadMin: 1,
    yearsAheadMax: 50,
    nameMax: 60,
  };

  /**
   * Build the page: read the stored state, wire the forms, render.
   */
  constructor() {
    this.state = App.loadState();
    this.goalForm = document.querySelector("#goal-form");
    this.entryForm = document.querySelector("#entry-form");
    this.expenseList = document.querySelector("#expense-list");
    this.incomeList = document.querySelector("#income-list");
    this.goalSummary = document.querySelector("#goal-summary");
    this.planOutput = document.querySelector("#plan-output");
    this.progressBar = document.querySelector("#progress-bar");
    this.progressFill = document.querySelector("#progress-fill");
    this.progressFigures = document.querySelector("#progress-figures");
    this.entryStatus = document.querySelector("#entry-status");
  }

  /**
   * Wire the page's own forms and draw the first render.
   */
  start() {
    this.goalForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const result = this.setGoal({
        name: document.querySelector("#goal-name").value.trim(),
        targetAmount: Number(document.querySelector("#goal-amount").value),
        deadline: document.querySelector("#goal-deadline").value,
        monthlyIncome: Number(document.querySelector("#goal-income").value),
      });
      if (!result.ok) {
        this.showGoalMessage(result.reason, result.field);
        return;
      }
      this.goalForm.reset();
      document.querySelector("#status").textContent = "Goal saved.";
    });
    this.entryForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const kind = document.querySelector("#entry-kind").value === "income" ? "income" : "expense";
      const result = this.addEntry({
        label: document.querySelector("#entry-label").value.trim(),
        kind: kind,
        amount: Number(document.querySelector("#entry-amount").value),
      });
      if (!result.ok) {
        this.showEntryMessage(result.reason);
        return;
      }
      this.entryForm.reset();
      document.querySelector("#entry-kind").value = kind;
      document.querySelector("#entry-label").focus();
    });
    this.expenseList.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-remove]");
      if (button) {
        this.removeEntry(button.dataset.remove);
      }
    });
    this.incomeList.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-remove]");
      if (button) {
        this.removeEntry(button.dataset.remove);
      }
    });
    this.render();
  }

  /**
   * The browser's localStorage, or null when there is none, as in a test runner or when
   * the browser blocks storage. The page then keeps state in memory only.
   *
   * :return: The storage, or null.
   */
  static storage() {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage;
      }
    } catch (error) {
      // Some browsers throw when storage is read with cookies blocked.
    }
    return null;
  }

  /**
   * Read the stored state, or start empty.
   *
   * :return: The state object.
   */
  static loadState() {
    const store = App.storage();
    if (store) {
      try {
        const raw = store.getItem(App.STORE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.version === App.VERSION && Array.isArray(parsed.entries)) {
            return parsed;
          }
        }
      } catch (error) {
        // Storage can be full, disabled or hold an older shape; the page then starts empty.
      }
    }
    return {
      version: App.VERSION,
      goal: null,
      entries: [],
      savedAmount: 0,
      revision: 0,
    };
  }

  /**
   * Persist the state. With no storage, the state stays in memory. A failed write keeps
   * the in-memory state and returns a refusal, so the caller can roll its change back.
   *
   * :return: {ok: true} or {ok: false, reason}.
   */
  save() {
    const store = App.storage();
    if (!store) {
      return { ok: true };
    }
    try {
      store.setItem(App.STORE_KEY, JSON.stringify(this.state));
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: "This browser could not save the page's data. The change shows on the page but may be lost when it closes." };
    }
  }

  /**
   * Today's date, worked out fresh on every read so a page left open past midnight
   * still reports the right day.
   *
   * :return: The date in the form the actions take, YYYY-MM-DD.
   */
  static today() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
  }

  /**
   * Read the whole state for display: goal, entries, totals, plan and page facts.
   * Copies, never live objects. Other visitors' records do not exist here: the page
   * holds one visitor's own numbers only.
   *
   * :return: The state as plain JSON data.
   */
  getState() {
    const plan = this.computePlan();
    return {
      today: App.today(),
      currency: "currency units",
      goal: this.state.goal ? { ...this.state.goal } : null,
      entries: this.state.entries.map((entry) => ({ ...entry })),
      savedAmount: this.state.savedAmount,
      monthlyIncome: plan.monthlyIncome,
      monthlyExpenses: plan.monthlyExpenses,
      monthlySurplus: plan.monthlySurplus,
      plan: plan,
      revision: this.state.revision,
      facts: {
        demo: document.querySelector("#demo-note").textContent.trim(),
        contact: document.querySelector("#contact").textContent.trim(),
        privacy: document.querySelector("#privacy-note").textContent.trim(),
      },
    };
  }

  /**
   * Work out the monthly plan from the current goal and entries. This is a pure
   * function: it changes nothing.
   *
   * :return: The plan with totals, per-month need, months left and a verdict.
   */
  computePlan() {
    const entries = this.state.entries;
    let income = 0;
    let expenses = 0;
    for (const entry of entries) {
      if (entry.kind === "income") {
        income += entry.amount;
      } else {
        expenses += entry.amount;
      }
    }
    const monthlyIncome = income;
    const monthlyExpenses = expenses;
    const monthlySurplus = monthlyIncome - monthlyExpenses;
    const goal = this.state.goal;
    const plan = {
      monthlyIncome,
      monthlyExpenses,
      monthlySurplus,
      goal: goal ? { ...goal } : null,
      hasGoal: Boolean(goal),
      monthsLeft: null,
      monthsNeeded: null,
      perMonthNeeded: null,
      verdict: null,
      verdictOk: null,
    };
    if (!goal) {
      plan.verdict = "Set a savings goal to see a plan.";
      plan.verdictOk = false;
      return plan;
    }
    const today = App.today();
    const daysLeft = App.daysBetween(today, goal.deadline);
    const monthsLeft = Math.max(0, Math.floor(daysLeft / 30.4375));
    plan.monthsLeft = monthsLeft;
    plan.perMonthNeeded = Math.max(0, Math.ceil(Math.max(0, goal.targetAmount - this.state.savedAmount) / Math.max(1, monthsLeft)));
    if (goal.targetAmount <= this.state.savedAmount) {
      plan.verdict = `Goal "${goal.name}" is already met at ${this.state.savedAmount} of ${goal.targetAmount} saved. Time to pick a new one.`;
      plan.verdictOk = true;
      return plan;
    }
    if (monthsLeft <= 0) {
      plan.verdict = `The deadline ${goal.deadline} has passed. Move the deadline or save ${Math.max(0, goal.targetAmount - this.state.savedAmount)} as soon as you can.`;
      plan.verdictOk = false;
      return plan;
    }
    const savedByDeadline = this.state.savedAmount + Math.max(0, monthlySurplus) * monthsLeft;
    if (monthlySurplus <= 0) {
      plan.verdict = `Your entries leave ${monthlySurplus} per month. The plan needs ${plan.perMonthNeeded} a month to reach ${goal.targetAmount} by ${goal.deadline}. Trim an expense or add income.`;
      plan.verdictOk = false;
    } else if (savedByDeadline >= goal.targetAmount) {
      plan.verdict = `Saving ${monthlySurplus} a month reaches ${goal.targetAmount} by ${goal.deadline}, with about ${savedByDeadline - goal.targetAmount} to spare.`;
      plan.verdictOk = true;
    } else {
      plan.verdict = `Saving ${monthlySurplus} a month falls short by about ${goal.targetAmount - savedByDeadline}. You would need ${plan.perMonthNeeded} a month to reach ${goal.targetAmount} by ${goal.deadline}.`;
      plan.verdictOk = false;
    }
    return plan;
  }

  /**
   * Days between two YYYY-MM-DD dates, worked out from the wall clock, not from
   * values the page set when it loaded.
   *
   * :param from: The start date, YYYY-MM-DD.
   * :param to: The end date, YYYY-MM-DD.
   * :return: The whole days, negative when `to` is before `from`.
   */
  static daysBetween(from, to) {
    const [fy, fm, fd] = from.split("-").map(Number);
    const [ty, tm, td] = to.split("-").map(Number);
    const fromUtc = Date.UTC(fy, fm - 1, fd);
    const toUtc = Date.UTC(ty, tm - 1, td);
    return Math.round((toUtc - fromUtc) / 86400000);
  }

  /**
   * Set or replace the savings goal.
   *
   * :param args: name, targetAmount, deadline (YYYY-MM-DD) and monthlyIncome.
   * :return: The updated state, or {ok: false, reason, field}.
   */
  setGoal(args) {
    const limits = App.LIMITS;
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (name.length > limits.nameMax) {
      return { ok: false, reason: `The goal name can hold at most ${limits.nameMax} characters.`, field: "name" };
    }
    const amount = Number(args.targetAmount);
    if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < limits.amountMin || amount > limits.amountMax) {
      return { ok: false, reason: `The target amount must be a whole number between ${limits.amountMin} and ${limits.amountMax}.`, field: "targetAmount" };
    }
    if (typeof args.deadline !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(args.deadline)) {
      return { ok: false, reason: "Give the deadline as YYYY-MM-DD.", field: "deadline" };
    }
    const [yy, mm, dd] = args.deadline.split("-").map(Number);
    const probe = new Date(Date.UTC(yy, mm - 1, dd));
    const real = probe.getUTCFullYear() === yy && probe.getUTCMonth() === mm - 1 && probe.getUTCDate() === dd;
    if (!real) {
      return { ok: false, reason: "That deadline is not a real calendar date.", field: "deadline" };
    }
    const today = App.today();
    const daysAhead = App.daysBetween(today, args.deadline);
    if (daysAhead < 0) {
      return { ok: false, reason: `The deadline must be today or later. Today is ${today}.`, field: "deadline" };
    }
    if (daysAhead / 365.25 < limits.yearsAheadMin || daysAhead / 365.25 > limits.yearsAheadMax) {
      return { ok: false, reason: `The deadline must be between ${limits.yearsAheadMin} and ${limits.yearsAheadMax} years from today. Today is ${today}.`, field: "deadline" };
    }
    const income = Number(args.monthlyIncome);
    if (!Number.isFinite(income) || !Number.isInteger(income) || income < 0 || income > limits.amountMax) {
      return { ok: false, reason: `Monthly income must be a whole number from 0 to ${limits.amountMax}.`, field: "monthlyIncome" };
    }
    const previousGoal = this.state.goal;
    this.state.goal = {
      name: name || "Savings goal",
      targetAmount: amount,
      deadline: args.deadline,
      monthlyIncome: income,
      setOn: today,
    };
    this.state.revision += 1;
    const savedState = this.save();
    this.render();
    if (!savedState.ok) {
      // Undo the in-memory change so the page and storage never disagree.
      this.state.goal = previousGoal;
      this.state.revision -= 1;
      this.render();
      return savedState;
    }
    return this.getState();
  }

  /**
   * Add one income or expense entry.
   *
   * :param args: label, kind ("income" or "expense") and a positive integer amount.
   * :return: The updated state, or {ok: false, reason, field}.
   */
  addEntry(args) {
    const limits = App.LIMITS;
    const label = typeof args.label === "string" ? args.label.trim() : "";
    if (!label) {
      return { ok: false, reason: "Give the entry a label, such as Rent or Freelance work.", field: "label" };
    }
    if (label.length > limits.labelMax) {
      return { ok: false, reason: `The label can hold at most ${limits.labelMax} characters.`, field: "label" };
    }
    const kind = args.kind === "income" ? "income" : args.kind === "expense" ? "expense" : null;
    if (kind === null) {
      return { ok: false, reason: 'The type must be "income" or "expense".', field: "kind" };
    }
    const amount = Number(args.amount);
    if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < limits.amountMin || amount > limits.amountMax) {
      return { ok: false, reason: `The amount must be a whole number between ${limits.amountMin} and ${limits.amountMax}.`, field: "amount" };
    }
    if (this.state.entries.length >= limits.entriesMax) {
      return { ok: false, reason: `The page holds at most ${limits.entriesMax} entries. Remove one first.`, field: "label" };
    }
    if (this.state.entries.some((entry) => entry.label.toLowerCase() === label.toLowerCase())) {
      return { ok: false, reason: `An entry called "${label}" is already on the page. Remove it first or pick another label.`, field: "label" };
    }
    const id = App.makeEntryId();
    const previousEntries = this.state.entries;
    this.state.entries = this.state.entries.concat([{ id: id, label: label, kind: kind, amount: amount }]);
    this.state.revision += 1;
    const savedState = this.save();
    this.render();
    if (!savedState.ok) {
      this.state.entries = previousEntries;
      this.state.revision -= 1;
      this.render();
      return savedState;
    }
    return this.getState();
  }

  /**
   * Remove one entry by its id, the id that website_get_budget_state returns.
   *
   * :param id: The entry's id.
   * :return: The updated state, or {ok: false, reason, field}.
   */
  removeEntry(id) {
    if (typeof id !== "string" || !id) {
      return { ok: false, reason: "Give the id of the entry to remove, from website_get_budget_state.", field: "id" };
    }
    const entry = this.state.entries.find((candidate) => candidate.id === id);
    if (!entry) {
      return { ok: false, reason: `No entry has id ${id}. Read website_get_budget_state again: the visitor can also change the page.`, field: "id" };
    }
    const previousEntries = this.state.entries;
    this.state.entries = this.state.entries.filter((candidate) => candidate.id !== id);
    this.state.revision += 1;
    const savedState = this.save();
    this.render();
    if (!savedState.ok) {
      this.state.entries = previousEntries;
      this.state.revision -= 1;
      this.render();
      return savedState;
    }
    return this.getState();
  }

  /**
   * Make a fresh entry id.
   *
   * :return: The id, such as "e-3f9a2c".
   */
  static makeEntryId() {
    const bytes = new Uint8Array(4);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let index = 0; index < bytes.length; index += 1) {
        bytes[index] = Math.floor(Math.random() * 256);
      }
    }
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `e-${hex}`;
  }

  /**
   * Show the goal form's refusal next to the field and in the status line.
   *
   * :param reason: The site's reason.
   * :param field: The field's id suffix, or null.
   */
  showGoalMessage(reason, field) {
    const goalField = field ? document.querySelector(`#goal-${field}`) : null;
    if (goalField) {
      goalField.setCustomValidity(reason);
      this.goalForm.reportValidity();
    } else {
      document.querySelector("#status").textContent = reason;
    }
  }

  /**
   * Show the entry form's refusal in the visible status line.
   *
   * :param reason: The site's reason.
   */
  showEntryMessage(reason) {
    this.entryStatus.textContent = reason;
    if (this.entryStatus.classList) {
      this.entryStatus.classList.remove("visually-hidden");
    }
  }

  /**
   * Draw the goal summary, the lists and the plan. Keeps focus where it is.
   */
  render() {
    const plan = this.computePlan();
    this.renderGoalSummary(plan);
    this.renderEntries();
    this.renderPlan(plan);
  }

  /**
   * Draw the goal summary panel.
   *
   * :param plan: The plan from computePlan().
   */
  renderGoalSummary(plan) {
    const goal = this.state.goal;
    if (!goal) {
      this.goalSummary.innerHTML = "<p class='note'>No goal yet. Set one above to get a plan.</p>";
      return;
    }
    this.goalSummary.innerHTML = `<p><strong>${App.escape(goal.name)}</strong>: save ${goal.targetAmount} by ${goal.deadline}. Monthly income on the goal: ${goal.monthlyIncome}.</p>`;
  }

  /**
   * Draw the two entry lists.
   */
  renderEntries() {
    const makeItem = (entry) => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = `${entry.label} · ${entry.amount}`;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "remove-entry";
      button.dataset.remove = entry.id;
      button.textContent = "Remove";
      button.setAttribute("aria-label", `Remove ${entry.label}`);
      item.append(name, button);
      return item;
    };
    this.expenseList.replaceChildren(...this.state.entries.filter((entry) => entry.kind === "expense").map(makeItem));
    this.incomeList.replaceChildren(...this.state.entries.filter((entry) => entry.kind === "income").map(makeItem));
  }

  /**
   * Draw the plan panel and the progress bar.
   *
   * :param plan: The plan from computePlan().
   */
  renderPlan(plan) {
    const goal = this.state.goal;
    if (!goal) {
      this.planOutput.innerHTML = "<p class='note'>Set a goal to see the plan.</p>";
      this.progressBar.setAttribute("aria-valuenow", "0");
      this.progressFill.style.width = "0%";
      this.progressFigures.textContent = "0 of 0";
      return;
    }
    const rows = [
      `<p><strong>${App.escape(goal.name)}</strong>: ${goal.targetAmount} by ${goal.deadline}.</p>`,
      `<p>Monthly income from entries: ${plan.monthlyIncome}. Expenses: ${plan.monthlyExpenses}. Left to save: ${plan.monthlySurplus}.</p>`,
      `<p>At ${plan.monthlySurplus} a month you need about ${plan.monthsLeft} months left before the deadline.</p>`,
      `<p>${App.escape(plan.verdict)}</p>`,
    ];
    this.planOutput.innerHTML = rows.join("");
    const remaining = Math.max(0, goal.targetAmount - this.state.savedAmount);
    const percent = goal.targetAmount > 0 ? Math.min(100, Math.round((this.state.savedAmount / goal.targetAmount) * 100)) : 0;
    this.progressBar.setAttribute("aria-valuenow", String(percent));
    this.progressFill.style.width = `${percent}%`;
    this.progressFigures.textContent = `${this.state.savedAmount} of ${goal.targetAmount} saved · ${remaining} to go`;
  }

  /**
   * Escape text for innerHTML, so a label or a name can never inject markup.
   *
   * :param text: The text.
   * :return: The escaped text.
   */
  static escape(text) {
    return String(text)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }
}

// Start only on the site's page. The page object exists before any form is used.
if (typeof document !== "undefined" && document.querySelector("#goal-form")) {
  App.page = new App();
  App.page.start();
}
