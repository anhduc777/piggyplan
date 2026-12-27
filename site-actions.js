// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps an operation of the running planner page (App.page). The business
// rules stay in script.js. Operations return {ok: false, reason, field} when they refuse
// input, before changing anything. A throw is reported as "unknown".
// script.js is imported by the same URL that index.html uses, so there is one page state.
import { App } from "./script.js";

/**
 * Describes PiggyPlan's operations as actions the agents can call.
 *
 * Each action wraps a function the page already uses, so the assistant and the manual
 * UI share one set of rules. The runtime validates arguments against inputSchema before
 * execute runs.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getBudgetStateAction());
    actions.register(SiteActions.computePlanAction());
    actions.register(SiteActions.addEntryAction());
    actions.register(SiteActions.removeEntryAction());
    actions.register(SiteActions.setGoalAction());
  }

  /**
   * Describe the read action that returns the page's data and current state.
   *
   * :return: The action definition.
   */
  static getBudgetStateAction() {
    return {
      name: "get_budget_state",
      description: "Read the page's state: today's date, the savings goal (name, target amount, deadline, monthly income), every income and expense entry with its id, the amount saved so far, the monthly totals and the current plan. Call it before answering about the goal, the entries or the plan, and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.getBudgetState,
    };
  }

  /**
   * Return a fresh copy of the page state.
   *
   * :return: The page state as plain JSON data.
   */
  static getBudgetState() {
    return App.page.getState();
  }

  /**
   * Describe the plan read, which reads and changes nothing.
   *
   * :return: The action definition.
   */
  static computePlanAction() {
    return {
      name: "compute_plan",
      description: "Work out the monthly savings plan from the current goal and entries: monthly income and expenses, what is left to save, months left before the deadline, the amount to save per month, and a plain-language verdict. The same plan the page shows. Changes nothing on the page. Call website_get_budget_state in the same turn for the entries it is built from.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.computePlan,
    };
  }

  /**
   * Compute the plan through the page's own pure function.
   *
   * :return: The plan.
   */
  static computePlan() {
    return App.page.computePlan();
  }

  /**
   * Describe a reversible write the agent may run without a confirmation dialog.
   *
   * :return: The action definition.
   */
  static addEntryAction() {
    return {
      name: "add_entry",
      description: "Call it only when the visitor asks. Add one income or expense entry to the page's monthly lists, keeping the existing entries. kind is \"income\" or \"expense\"; the amount is a positive whole number. The page refuses a label it already has. Returns the updated state, or ok false with a reason.",
      // "write" runs immediately. The visitor can undo it on the page, with the entry's Remove button.
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["label", "kind", "amount"],
        properties: {
          label: {
            type: "string",
            minLength: 1,
            maxLength: 60,
            description: "The entry's label, such as Rent or Freelance work, as the visitor gave it.",
          },
          kind: {
            type: "string",
            enum: ["expense", "income"],
            description: "Whether the entry is money going out (expense) or coming in (income) each month.",
          },
          amount: {
            type: "integer",
            minimum: 1,
            maximum: 100000000,
            description: "The amount per month, a positive whole number.",
          },
        },
      },
      execute: SiteActions.addEntry,
    };
  }

  /**
   * Add an entry through the page's own function.
   *
   * :param args: The validated arguments with label, kind and amount.
   * :return: The updated page state, or {ok: false, reason}.
   */
  static addEntry(args) {
    return App.page.addEntry(args);
  }

  /**
   * Describe a reversible write that removes one entry.
   *
   * :return: The action definition.
   */
  static removeEntryAction() {
    return {
      name: "remove_entry",
      description: "Call it only when the visitor asks. Remove one income or expense entry by its id, the id that website_get_budget_state returns. In the turn you call it, first call website_get_budget_state and wait for its result: ids change when the visitor edits the page. The visitor can undo this on the page by adding the entry again. Returns the updated state, or ok false with a reason.",
      // "write" runs immediately. The page's own Remove button makes the same change,
      // and adding the entry again undoes it.
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: {
            type: "string",
            minLength: 1,
            maxLength: 40,
            description: "The entry's id from website_get_budget_state, such as e-3f9a2c.",
          },
        },
      },
      execute: SiteActions.removeEntry,
    };
  }

  /**
   * Remove an entry through the page's own function.
   *
   * :param args: The validated arguments with id.
   * :return: The updated page state, or {ok: false, reason}.
   */
  static removeEntry(args) {
    return App.page.removeEntry(args.id);
  }

  /**
   * Describe a reversible write that sets or replaces the goal.
   *
   * :return: The action definition.
   */
  static setGoalAction() {
    return {
      name: "set_goal",
      description: "Call it only when the visitor asks to set or change the savings goal. Replaces the whole goal: name, target amount, deadline and the monthly income recorded on the goal. The deadline must be YYYY-MM-DD, today or later, and at most 50 years ahead. Returns the updated state, or ok false with a reason. This does not move or save any money.",
      // "write" runs immediately. The visitor can set a different goal on the page at
      // any time, so the change is undoable.
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["targetAmount", "deadline", "monthlyIncome"],
        properties: {
          name: {
            type: "string",
            maxLength: 60,
            description: "The goal's name, such as New laptop. Optional: the page then names it Savings goal.",
          },
          targetAmount: {
            type: "integer",
            minimum: 1,
            maximum: 100000000,
            description: "The total amount to save, a positive whole number.",
          },
          deadline: {
            type: "string",
            format: "date",
            description: "The date to reach the goal by, YYYY-MM-DD. Today or later.",
          },
          monthlyIncome: {
            type: "integer",
            minimum: 0,
            maximum: 100000000,
            description: "The monthly income the visitor gave for the goal, a whole number of 0 or more.",
          },
        },
      },
      execute: SiteActions.setGoal,
    };
  }

  /**
   * Set the goal through the page's own function.
   *
   * :param args: The validated arguments.
   * :return: The updated page state, or {ok: false, reason}.
   */
  static setGoal(args) {
    return App.page.setGoal(args);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
