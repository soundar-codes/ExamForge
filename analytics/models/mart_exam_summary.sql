SELECT
  e.exam_id,
  e.title,
  e.exam_type,
  COUNT(a.attempt_id) AS total_attempts,
  ROUND(AVG(a.total_score), 2) AS avg_score
FROM {{ source('raw', 'exams') }} e
LEFT JOIN {{ source('raw', 'attempts') }} a ON a.exam_id = e.exam_id
GROUP BY e.exam_id, e.title, e.exam_type
