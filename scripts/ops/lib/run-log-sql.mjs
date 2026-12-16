/**
 * The run log's one read of yesterday's duty runs (scripts/ops/run-log.mjs), kept apart so the Worker tests can run
 * it against the real migrated schema. Every executor is read the way alarms/kendra.ts `runsFor` reads it: a local job
 * reports into duty_runs, a Worker duty leaves a `ran_in_worker` audit row, and an agent duty is the task its
 * `materialised` audit row made (done is ok, failed or cancelled is failed, anything still open is not counted yet).
 */
export function runsSql(since) {
  return `SELECT r.duty_id, r.outcome, json_extract(s.task_input, '$.local_job') AS local_job, e.name AS owner
            FROM duty_runs r JOIN standing_duties s ON s.id = r.duty_id LEFT JOIN employees e ON e.id = s.employee_id
           WHERE r.finished_at >= ${Number(since)} AND s.executor NOT IN ('worker', 'agent')
          UNION ALL
          SELECT s.id, 'ok', json_extract(s.task_input, '$.local_job'), e.name
            FROM audit_log a JOIN standing_duties s ON s.id = a.entity_id LEFT JOIN employees e ON e.id = s.employee_id
           WHERE a.entity_type = 'standing_duty' AND a.action = 'ran_in_worker' AND s.executor = 'worker' AND a.ts >= ${Number(since)}
          UNION ALL
          SELECT s.id, CASE WHEN t.status = 'done' THEN 'ok' ELSE 'failed' END, json_extract(s.task_input, '$.local_job'), e.name
            FROM audit_log a JOIN standing_duties s ON s.id = a.entity_id JOIN tasks t ON t.id = json_extract(a.detail, '$.task_id')
            LEFT JOIN employees e ON e.id = s.employee_id
           WHERE a.entity_type = 'standing_duty' AND a.action = 'materialised' AND s.executor = 'agent' AND a.ts >= ${Number(since)}
             AND t.status IN ('done', 'failed', 'cancelled')`;
}
