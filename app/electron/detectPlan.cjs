function expandQuestionRuns(questions = [], rounds = 1) {
  const repeatCount = Math.max(1, Math.min(20, Number(rounds) || 1));
  return (questions || [])
    .map(question => String(question || '').trim())
    .filter(Boolean)
    .flatMap(question => Array.from({ length: repeatCount }, () => question));
}

module.exports = { expandQuestionRuns };
