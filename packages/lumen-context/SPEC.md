# SPEC.md

```json
{
  "plugin": "@openclaw-community/lumen-context",
  "configFlags": [
    {
      "name": "corePort",
      "type": "boolean",
      "default": true,
      "description": "Enables core context-engine port behavior."
    },
    {
      "name": "smartCompaction",
      "type": "boolean",
      "default": true,
      "description": "Enables smart compaction orchestration."
    },
    {
      "name": "dynamicAssembly",
      "type": "boolean",
      "default": true,
      "description": "Enables dynamic context assembly from ranked memory blocks."
    },
    {
      "name": "entityLookup",
      "actualFlag": "sessionSearch",
      "type": "boolean",
      "default": true,
      "description": "Enables session/entity lookup for recall augmentation."
    },
    {
      "name": "subagentIntelligence",
      "type": "boolean",
      "default": true,
      "description": "Enables subagent context preparation and writeback logic."
    },
    {
      "name": "turnLearning",
      "type": "boolean",
      "default": true,
      "description": "Enables post-turn learning signals and relevance capture."
    },
    {
      "name": "fullCompaction",
      "type": "boolean",
      "default": false,
      "description": "Enables full-history compaction mode."
    },
    {
      "name": "channelPartitioning",
      "type": "boolean",
      "default": false,
      "description": "Enables channel-aware partitioning during compaction."
    },
    {
      "name": "compactionTakeover",
      "type": "boolean",
      "default": false,
      "description": "Allows plugin compaction logic to take over default flow."
    },
    {
      "name": "entityScoring",
      "type": "boolean",
      "default": false,
      "description": "Enables entity scoring to prioritize important entities."
    },
    {
      "name": "entitySummary",
      "type": "boolean",
      "default": false,
      "description": "Enables entity summary generation in compaction outputs."
    }
  ]
}
```
