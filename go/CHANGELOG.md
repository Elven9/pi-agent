# Changelog

## [0.6.0](https://github.com/Elven9/pi-agent/compare/go/v0.5.0...go/v0.6.0) (2027-01-01)


### ⚠ BREAKING CHANGES

* **session-parser:** Subagent.Scenario is removed; use Subagent.Role, which holds the role from data.role or, in older records, data.scenario.

### Features

* **session-parser:** read the pi-agent.role entry of subagent sessions ([96d4136](https://github.com/Elven9/pi-agent/commit/96d41366b1632ad8801860105d0a8e6a2df05d0a))
* **session-parser:** replace Subagent.Scenario with Subagent.Role ([a515bf0](https://github.com/Elven9/pi-agent/commit/a515bf060ec7e0ee2904fa2b850d80ffaf28f4b7))

## [0.5.0](https://github.com/Elven9/pi-agent/compare/go/v0.4.0...go/v0.5.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* **session-parser:** Metrics.Tokens and Metrics.CostUSD are pointers, nil for version 2 entries; MetricsVersion is 2 (MetricsVersionWithTotals is 1).

### Features

* **session-parser:** read thinking levels, labels, usage entries and every message role ([437ab20](https://github.com/Elven9/pi-agent/commit/437ab208fb224c3e85f686f5f0e5ace75a734a69))
* **session-parser:** sum session usage like pi and read metrics version 2 ([be4fe4c](https://github.com/Elven9/pi-agent/commit/be4fe4c0cd4ad229c4efd391408f548f8c3d8ade))

## [0.4.0](https://github.com/Elven9/pi-agent/compare/go/v0.3.0...go/v0.4.0) (2026-12-01)


### Features

* **session-parser:** read recorded skill loads from pi-agent.skill-load entries ([8d5e7d8](https://github.com/Elven9/pi-agent/commit/8d5e7d88d698f21182d6eca38988ffcba5dc7853))
* **session-parser:** read subagent session links both ways ([fa28395](https://github.com/Elven9/pi-agent/commit/fa28395e7ec07744433705fee3b274c61ecd09b9))

## [0.3.0](https://github.com/Elven9/pi-agent/compare/go/v0.2.0...go/v0.3.0) (2026-11-19)


### Features

* **go:** read the session's last activity time ([b7a4c8d](https://github.com/Elven9/pi-agent/commit/b7a4c8d72936d1aaa9bf7c19ae6f80a4c80096f6))
* **subagent:** allow spawning a general subagent without a scenario ([583b84c](https://github.com/Elven9/pi-agent/commit/583b84c24e11bb0209836728a7c166953ceec030))
* **subagent:** choose a model and thinking level per subagent ([b43924c](https://github.com/Elven9/pi-agent/commit/b43924cbc5d47cdc211c4ac382f113dda38ae191))

## [0.2.0](https://github.com/Elven9/pi-agent/compare/go/v0.1.1...go/v0.2.0) (2026-11-17)


### Features

* **go:** parse codemode nested calls and the skills a session used ([ed1513e](https://github.com/Elven9/pi-agent/commit/ed1513e9d7f946aa7451f42cb20f08f60921fc8e))
* **go:** parse codemode scripts and their intent ([f663608](https://github.com/Elven9/pi-agent/commit/f66360875557bd41f2c0c63e69fdedc38df30351))
* **go:** parse which project workflows and docs were read ([cd9f56f](https://github.com/Elven9/pi-agent/commit/cd9f56f4739031a5936ab6dc4090fcd503b07d86))
* **go:** read the session scenario and project ([74e81d2](https://github.com/Elven9/pi-agent/commit/74e81d230fa71823632e9da84d0fa3af4b6b58b1))

## [0.1.1](https://github.com/Elven9/pi-agent/compare/go/v0.1.0...go/v0.1.1) (2026-11-17)


### Bug Fixes

* **go:** accept the default tags source in session metadata ([e15f0f6](https://github.com/Elven9/pi-agent/commit/e15f0f6fae98b37a987b9470b672db37e77d9ebf))

## 0.1.0 (2026-11-16)


### Features

* **go:** add session-parser package for pi session files ([3283243](https://github.com/Elven9/pi-agent/commit/32832436f10b6b9681f617b723fa02a5203c4bc0))
* **go:** make session-parser strict and add the current branch ([4d84afa](https://github.com/Elven9/pi-agent/commit/4d84afac73e9285e69534ba2c347a5399a2f0480))
* **go:** parse session metadata ([b872140](https://github.com/Elven9/pi-agent/commit/b872140877bdaa41bcc4c529fad3c673e68374aa))
* **go:** parse session metrics ([86a4e07](https://github.com/Elven9/pi-agent/commit/86a4e0707518bc0f548a1eb0af6138013015fa41))
* **go:** parse subagents and their results ([d521fdd](https://github.com/Elven9/pi-agent/commit/d521fdd9c21f3b1a18b9056245771922065fb97d))
* **go:** parse tool calls with their results and tool-ref handles ([eef131c](https://github.com/Elven9/pi-agent/commit/eef131c8ca38a7a343552d610d4b4567fd09515e))
* installable releases (pi install git:github.com/Elven9/pi-agent@vX.Y.Z) ([f692972](https://github.com/Elven9/pi-agent/commit/f692972a9d50bf474f5b957206d1f63294a32d86))

## Changelog
