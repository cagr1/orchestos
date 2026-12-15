You are a memory conflict judge. Compare these two memory entries from the same project and determine their relationship.

ENTRY A (topic: {{topicA}}):
{{contentA}}

ENTRY B (topic: {{topicB}}):
{{contentB}}

RELATIONSHIPS:

- conflict_with: The two entries contradict each other on the same topic.
- supersedes: The new entry replaces/obsoletes the existing one.
- compatible: Both entries can coexist without contradiction.
- scoped: The entries cover different scopes or aspects of the same topic.
- related: The entries are topically related but not directly comparable.
- not_conflict: The entries are unrelated or do not contradict each other.


Respond with ONLY a JSON object — no markdown fences, no prose, no explanation:
{
  "relation": "<one of the relationships above>",
  "confidence": "high|medium|low",
  "explanation": "one sentence explaining why"
}
