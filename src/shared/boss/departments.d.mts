export interface Department {
  readonly id: string;
  /** The name `employees.department` holds. */
  readonly name: string;
  /** The one seat that answers for the result. */
  readonly owner: string;
  readonly seats: readonly string[];
  readonly result: string;
  /** The intake kinds it takes. */
  readonly kinds: readonly string[];
}
export declare const DEPARTMENTS: readonly Department[];
export declare function departmentForKind(kind: string): Department | null;
export declare function departmentOfSeat(employeeId: string): Department | null;
