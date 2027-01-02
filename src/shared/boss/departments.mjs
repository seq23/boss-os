/**
 * THE DEPARTMENT MAP (her words, 1 Jan 2027: "add the department map to step 5 for both"). Boss OS only:
 * West Peek OS keeps its own map in its own repo, and nothing is shared between them.
 *
 * A department is who answers for a kind of work and the one result they answer for. It is not a page, an
 * agent or a grant: naming a seat here gives it no new power.
 *
 * One list, keyed by seat id. Intake finds a seat through `departmentForKind`, mail handoffs compare department
 * ids, and a work item's department is its owner's: nothing is stored on the item. `employees.department`
 * holds the names for her to read (migration 0455); no rule compares that text.
 * Before this, intake looked up names no seat had held since the roster was renamed, so all unassigned work
 * fell to the lane's oldest seat.
 */
export const DEPARTMENTS = Object.freeze([
  { id: "executive_operations", name: "Executive Operations", owner: "emp_chief", seats: ["emp_chief"],
    result: "Her asks closed with proof, and decisions resolved",
    kinds: ["one_off", "recurring_duty", "scheduled_check", "triggered_workflow", "approval_request",
      "decision_support", "drafting", "west_peek_bridge", "new_agent_proposal"] },
  { id: "growth", name: "Growth & Distribution", owner: "emp_growth", seats: ["emp_growth"],
    result: "Qualified growth for each live business", kinds: [] },
  { id: "relationships", name: "Relationships & Origination", owner: "emp_relationship", seats: ["emp_relationship"],
    result: "Qualified matches with a real next step", kinds: ["relationship"] },
  { id: "research", name: "Research & Intelligence", owner: "emp_research", seats: ["emp_research"],
    result: "Sourced signals delivered to whoever should act on them", kinds: ["research"] },
  { id: "engineering", name: "Engineering & Product Delivery", owner: "emp_repo", seats: ["emp_repo"],
    result: "Changes and repairs proven live", kinds: ["repository"] },
  { id: "systems", name: "Systems & Reliability", owner: "emp_continuity", seats: ["emp_continuity"],
    result: "Every expected run happened, and every fault has a verified recovery", kinds: ["model_benchmark"] },
  { id: "risk", name: "Risk, Legal & Governance", owner: "emp_risk", seats: ["emp_risk", "emp_legal"],
    result: "Risks resolved and decisions dated", kinds: ["trading"] },
  { id: "personal_performance", name: "Personal Performance", owner: "emp_practice", seats: ["emp_practice"],
    result: "The practices she chose, kept going", kinds: ["coaching"] },
  { id: "knowledge", name: "Institutional Knowledge", owner: "emp_knowledge", seats: ["emp_knowledge"],
    result: "Decisions that can be traced to their source", kinds: ["memory_promotion"] },
].map((d) => Object.freeze(d)));

/** The department that takes this intake kind, or null for a kind nobody lists. */
export function departmentForKind(kind) {
  return DEPARTMENTS.find((d) => d.kinds.includes(kind)) ?? null;
}

/** The department a seat works in, or null for a seat on no list. */
export function departmentOfSeat(employeeId) {
  return DEPARTMENTS.find((d) => d.seats.includes(employeeId)) ?? null;
}
