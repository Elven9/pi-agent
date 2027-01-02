# Changelog

## [0.24.0](https://github.com/Elven9/pi-agent/compare/v0.23.0...v0.24.0) (2027-01-02)


### Features

* **profiles:** give debugger and the-sculptor gopls ([ed082fc](https://github.com/Elven9/pi-agent/commit/ed082fcfe87b84483654c0eca685f50386483777))
* **profiles:** give the leader scenarios the project state write tools ([47c6a84](https://github.com/Elven9/pi-agent/commit/47c6a847f5e16193f99c8517bbf9e48dfebfd3d5))
* **profiles:** include external skills per role ([f8a1fbe](https://github.com/Elven9/pi-agent/commit/f8a1fbe360ad10c7660d98e094c91c8540f65676))
* **project-state:** add drift check and mechanical fixes ([cd05613](https://github.com/Elven9/pi-agent/commit/cd0561344d925e610ac7cb06130e4861a67b165b))
* **project-state:** add project state library ([cb49a39](https://github.com/Elven9/pi-agent/commit/cb49a39681fa414575312a44f4af6ed20529ad0d))
* **project-state:** add project state tools extension ([66a466d](https://github.com/Elven9/pi-agent/commit/66a466d4cf9abdd9dc4c195e345b4e1211835ca7))
* **project-state:** batch project_update changes into one commit ([207ad4a](https://github.com/Elven9/pi-agent/commit/207ad4ad1cfaef4920fbda0474b3425bd8383d34))
* **project-state:** generate the design's module plans table ([9a66af6](https://github.com/Elven9/pi-agent/commit/9a66af67ca072ca16b22cc9863d88233f37ded89))
* **project:** add /project add to clone a repo into project.yaml ([9542535](https://github.com/Elven9/pi-agent/commit/954253551d444989baac4a1b979acfdef4af031a))
* **project:** add /project migrate to move headers to front matter ([3299856](https://github.com/Elven9/pi-agent/commit/3299856a241f8934325f526722289fc422e2f5a0))
* **project:** add /project sync to clone and update project repos ([178c08d](https://github.com/Elven9/pi-agent/commit/178c08d6af35ed6dd235eba566c1a8781c7ddf89))
* **project:** add repos and worktrees.dir to project.yaml ([82d46b6](https://github.com/Elven9/pi-agent/commit/82d46b636b4c111c24df1601e58eb36adc2b35bc))
* **roles:** keep role work inside the project repo it runs in ([27bcfca](https://github.com/Elven9/pi-agent/commit/27bcfca0ee2e189a7db2906a2f47ba2b34bcadac))
* **scenario-profile:** let profiles turn off extension tools ([71c34ee](https://github.com/Elven9/pi-agent/commit/71c34eeca4e67dd1a8a7585e679b6ed8b43a8f5d))
* **scenario-profile:** let the project pick skills, profiles allow them ([88499e2](https://github.com/Elven9/pi-agent/commit/88499e2c0abdd1134b123a3e6540ab5781ce0819))
* **scenario-profile:** move project-folder rules into global rules ([462f3c1](https://github.com/Elven9/pi-agent/commit/462f3c1d7bd1e4caf9092fce83713ecb00ff16bf))
* **scenarios:** point leads at the repos of the project folder ([8a474b8](https://github.com/Elven9/pi-agent/commit/8a474b8acd32cba69baa44e3b9db83be6d74a059))
* **skills:** rename goal-folder to project-folder with repos layout ([2cbb807](https://github.com/Elven9/pi-agent/commit/2cbb8077802114153d8d93e6025461ad228b36ff))
* **worktree:** take the worktree folder and repos from the project ([2f39db1](https://github.com/Elven9/pi-agent/commit/2f39db18291ddcc2aca7e36b2bf7c50834ec1142))


### Bug Fixes

* **project-state:** add a missing Milestones section above Repos ([cf59007](https://github.com/Elven9/pi-agent/commit/cf59007c243c4a9fe971b89cab4969a16374042b))
* **project-state:** require own work before a branch counts as merged ([4a26cf7](https://github.com/Elven9/pi-agent/commit/4a26cf7697b766999cb435836f6824ad00f02087))
* **project-state:** see plan branches merged and then deleted ([da53222](https://github.com/Elven9/pi-agent/commit/da53222915853026387a8a1f0f6f5abd7c2c7ed3))
* **subagent:** tell leaders and roles that a subagent already runs in its cwd ([705fb2a](https://github.com/Elven9/pi-agent/commit/705fb2a738251a5d4d16da89ae73b47c838c9ed9))


### Reverts

* **skills:** move golang back to the code-writer role folder ([657764d](https://github.com/Elven9/pi-agent/commit/657764d3e589401d342084a53fdb60d09c963093))

## [0.23.0](https://github.com/Elven9/pi-agent/compare/v0.22.0...v0.23.0) (2027-01-01)


### Features

* **context-view:** show a subagent's role in /context ([3baac4a](https://github.com/Elven9/pi-agent/commit/3baac4a561a488bd74be715537582dcc4447f538))
* **profiles:** add the code-lead scenario, replacing lead-code-writer ([e429385](https://github.com/Elven9/pi-agent/commit/e429385f75dec5b551b26c4bd83a1d4572e59586))
* **profiles:** add the sculptor-lead scenario ([59168a1](https://github.com/Elven9/pi-agent/commit/59168a15507e131b702ae3fff335ebc56dcec72a))
* **profiles:** bump role detail schemas for leaders ([f1ebfb3](https://github.com/Elven9/pi-agent/commit/f1ebfb33e687dbbd4bf066e99d2b6e2ca17800e5))
* **profiles:** rewrite role prompts for a leader, not a user ([4de5437](https://github.com/Elven9/pi-agent/commit/4de5437fad8e03ef7f2d01b6d17b1e1dd1cedbc8))
* **profiles:** split profiles into Scenario and Role types ([e4504e5](https://github.com/Elven9/pi-agent/commit/e4504e5c96aa1da35f149541b0f90d77585e9a1e))
* **scenario-profile:** apply --role in subagents, refuse misplaced flags ([c65e062](https://github.com/Elven9/pi-agent/commit/c65e06249468c5b62608eacba61f2c8179c87a22))
* **scenario-profile:** lay out skill folders per profile ([e3bf4f1](https://github.com/Elven9/pi-agent/commit/e3bf4f197ae019b30b72f03a6679b50d17aee997))
* **session-setup:** add the pi-agent.role entry and role protocol names ([0068a81](https://github.com/Elven9/pi-agent/commit/0068a81cd39d522783b839a867397e23e376a1b0))
* **skills:** add the shared goal-folder skill ([00ee5f2](https://github.com/Elven9/pi-agent/commit/00ee5f26578525cefec074bfc31cfd191a339486))
* **subagent:** record the child's role as role, read old scenario ([b32cbb1](https://github.com/Elven9/pi-agent/commit/b32cbb1af9fad332869d2520dc1f4caaa3da2a57))
* **subagent:** say role in the labels the leader and child read ([5c90092](https://github.com/Elven9/pi-agent/commit/5c90092188ef884b585eb4650d20b1a732cea167))
* **subagent:** spawn subagents by role with a per-session allowlist ([2751800](https://github.com/Elven9/pi-agent/commit/2751800536257417c60586d78c792b02e01f9fc2))
* **subagent:** start children with --role and read it from ROLE_CHANNEL ([4669697](https://github.com/Elven9/pi-agent/commit/466969773427d30f1bda4501f31037fe64496346))

## [0.22.0](https://github.com/Elven9/pi-agent/compare/v0.21.0...v0.22.0) (2026-12-31)


### Features

* **scenarios:** add a subagentDepth preset to scenarios ([7c48cae](https://github.com/Elven9/pi-agent/commit/7c48cae1c80d48b6889075288e612475773dadaa))
* **subagent:** add a cwd parameter to subagent_spawn ([666a8f8](https://github.com/Elven9/pi-agent/commit/666a8f85111670f49c7146deb7383f04a820e3cb))
* **subagent:** add subtree report protocol for middle agents ([423b38b](https://github.com/Elven9/pi-agent/commit/423b38b2698f58bb303c4e2d237ef2f41f9b5ebd))
* **subagent:** add the depth rules for nested subagents ([cee9213](https://github.com/Elven9/pi-agent/commit/cee921328abd1f0612339dcd5d02e43a4152e86f))
* **subagent:** decide, record and pass on each agent's depth ([dd2f871](https://github.com/Elven9/pi-agent/commit/dd2f8710b76e2e274d3b40d7863832ea834a25f9))
* **subagent:** keep middle residents awake while their tasks run ([d1876ab](https://github.com/Elven9/pi-agent/commit/d1876aba29fab05b6b3c921c8d800aebd92d7000))
* **subagent:** let a subagent with depth &gt;= 1 lead tasks ([8e5a906](https://github.com/Elven9/pi-agent/commit/8e5a9063256c6c7f12c6c807abee2619df79ef72))
* **subagent:** read subtree reports and keep middle tasks waiting ([a7470cb](https://github.com/Elven9/pi-agent/commit/a7470cbf8532f21e7023b0feff45267d16729218))
* **subagent:** refuse the model's spawns at top-level depth 0 ([3064f6f](https://github.com/Elven9/pi-agent/commit/3064f6fd9d091ceecae7ce649b497d34a09c409b))
* **subagent:** report a middle agent's subtree to its parent ([d22652c](https://github.com/Elven9/pi-agent/commit/d22652c6a06baf7a50089584aa07c601ac90cf7b))
* **subagent:** run children in their own process group ([7afabb3](https://github.com/Elven9/pi-agent/commit/7afabb31e5ec4d4b9465fd972b58621d20e859bb))
* **subagent:** show the agents running below each direct child ([16ab72e](https://github.com/Elven9/pi-agent/commit/16ab72eeb9ea8379dd2d916ea85534255722b13b))
* **subagent:** show the session's depth in the /agent header ([50e6a01](https://github.com/Elven9/pi-agent/commit/50e6a01c0493ea581fd1c22d216bcbdaf104b512))
* **subagent:** state the agent's depth in its system prompt ([714edd5](https://github.com/Elven9/pi-agent/commit/714edd589a4db4259538cd1f5c34f484d6d6ecb9))


### Bug Fixes

* **subagent:** keep a middle agent's identity out of its tasks' env ([5b38e75](https://github.com/Elven9/pi-agent/commit/5b38e7542fc0cb6824380200805431cf05d03900))

## [0.21.0](https://github.com/Elven9/pi-agent/compare/v0.20.0...v0.21.0) (2026-12-30)


### Features

* **subagent:** add page actions and open-at-line to the agent panel ([ab2721a](https://github.com/Elven9/pi-agent/commit/ab2721a130341fdfd974279d52294b3bc9d8afb2))
* **subagent:** add resident record types and message references ([0acbf75](https://github.com/Elven9/pi-agent/commit/0acbf757ff7e966013144772416746e204ab7018))
* **subagent:** add ResidentManager for long-lived subagents ([1c80019](https://github.com/Elven9/pi-agent/commit/1c800195d29eac9c658eb7f66c51e5a3331cc22d))
* **subagent:** add the leader-tools texts for residents ([e96c4c9](https://github.com/Elven9/pi-agent/commit/e96c4c98933ff436cc5f696fc1a9f9cf33cb76af))
* **subagent:** add the resident child protocol ([2ae2118](https://github.com/Elven9/pi-agent/commit/2ae21185a4e0a8fb117f863fed7ba07e7f99e927))
* **subagent:** browse and control residents in /agent ([6bab52f](https://github.com/Elven9/pi-agent/commit/6bab52f9ffac9d9ed653c0c558d52f325e281b0b))
* **subagent:** count resident IDs and upload resident sessions ([26b544d](https://github.com/Elven9/pi-agent/commit/26b544deff9a878409db7c3a967aaa087db9e4b7))
* **subagent:** derive resident state from the leader's branch ([962fc37](https://github.com/Elven9/pi-agent/commit/962fc37212695d6b1dc6bb25edefa3cf38eb383a))
* **subagent:** render resident messages as framed rows ([cd629c0](https://github.com/Elven9/pi-agent/commit/cd629c061de7f2a29108eeacec7245ed023146e6))
* **subagent:** show residents in the leader's widget and footer ([a503959](https://github.com/Elven9/pi-agent/commit/a503959981a8262c83d76f9dbb927774e49fffbe))
* **subagent:** show residents in the widget, footer and agent page ([aed42fe](https://github.com/Elven9/pi-agent/commit/aed42fe63ed660ea102b7ff04eaa08dc964c23ad))
* **subagent:** wire resident subagents into the leader ([e1955e7](https://github.com/Elven9/pi-agent/commit/e1955e7e3c1e0547155a2b4f951dc55e3bfbb2e4))

## [0.20.0](https://github.com/Elven9/pi-agent/compare/v0.19.0...v0.20.0) (2026-12-30)


### Features

* **ask-user:** add ask_user dialog tool for the model's questions ([9b1f073](https://github.com/Elven9/pi-agent/commit/9b1f07311e588dad57ae5b0e07f3e68593ef2dc8))
* **design-docs:** add decisions, acceptance criteria and user-set ready ([999b14f](https://github.com/Elven9/pi-agent/commit/999b14f9a86b8c73b0e884c572b5f3fb57e7a718))
* **project:** accept a git remote pinned to a tag in --project ([2fb4d5b](https://github.com/Elven9/pi-agent/commit/2fb4d5b4e238c6ce18e724778918b12588f68663))
* **scenarios:** add a how-to-ask section to the-sculptor ([ffbf65d](https://github.com/Elven9/pi-agent/commit/ffbf65d9919e22fc1e5347eba09acbde891ea3f0))
* **scenarios:** drop synotool from the-sculptor ([b01731d](https://github.com/Elven9/pi-agent/commit/b01731df8d75c48e9c9f210690e33e6ff4b7515e))
* **scenarios:** let the-sculptor ask with ask_user ([59f6df1](https://github.com/Elven9/pi-agent/commit/59f6df194d2da7765efb1772f189502fc7f51fac))


### Bug Fixes

* **subagent:** show results waiting for a busy leader ([91c3e71](https://github.com/Elven9/pi-agent/commit/91c3e7184b9bd73e731f36016e8c8e68ef50304b))

## [0.19.0](https://github.com/Elven9/pi-agent/compare/v0.18.0...v0.19.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* **prompts:** the first argument is a design folder or issue URL instead of a plan version.
* **skills:** design-docs no longer writes doc/<version>-design.md and doc/plan/<version>/.

### Features

* **prompts:** lead-code-writer can fast-merge or open a PR ([e0b71c7](https://github.com/Elven9/pi-agent/commit/e0b71c7091ceef78f376cccc3b2499b3b852a0f8))
* **prompts:** lead-code-writer implements a design on a feature branch ([a02d9c3](https://github.com/Elven9/pi-agent/commit/a02d9c379428eea74b7f5dc1126ac17cff9e914e))
* **scenarios:** the-sculptor may commit and publish design records ([880d3fb](https://github.com/Elven9/pi-agent/commit/880d3fb5432fbcf0b0cf847e2ed3dfe88f777e41))
* **skills:** design-docs names designs by codename and records their base ([13f119d](https://github.com/Elven9/pi-agent/commit/13f119d4cc023586c8eb5fb794740c00deca827a))
* **skills:** design-docs supports a design-repo layout and an issue layout ([c6db761](https://github.com/Elven9/pi-agent/commit/c6db7616826eac67442f0037c5e2c7db2f4cd872))

## [0.18.0](https://github.com/Elven9/pi-agent/compare/v0.17.0...v0.18.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **scenarios:** --scenario work-request-triage and its subagent scenario no longer exist.
* **scenarios:** the-sculptor results use detailKind the-sculptor/v2.

### Features

* **prompts:** add lead-code-writer prompt template ([61c3c49](https://github.com/Elven9/pi-agent/commit/61c3c49d570ff68c0dddfee144925895786054cf))
* **scenarios:** refocus the-sculptor on design method across areas ([9e20ddc](https://github.com/Elven9/pi-agent/commit/9e20ddc586e8389541b5dec4c24b61413a5e8e6a))
* **scenarios:** remove the work-request-triage scenario ([8609330](https://github.com/Elven9/pi-agent/commit/8609330aa9761746b2a7d3587f0b24563ef21f13))
* **scenarios:** the-sculptor detail schema v2 ([f375ec0](https://github.com/Elven9/pi-agent/commit/f375ec0900c67d70169ca1d5fa5b23d80148056e))
* **scenarios:** the-sculptor writes versioned design docs and component plans ([399d251](https://github.com/Elven9/pi-agent/commit/399d25178ce3796b57c5496c8b6c598cfc09e525))
* **skills:** add manual design-docs skill for the-sculptor ([d44910a](https://github.com/Elven9/pi-agent/commit/d44910aa30fd6dce9b4dd4b2cc17804073304065))

## [0.17.0](https://github.com/Elven9/pi-agent/compare/v0.16.0...v0.17.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* **metrics:** pi-agent.metrics entries no longer have tokens and costUsd; readers must sum usage from the session file instead.
* remove herdr-session-name extension

### Features

* **metrics:** drop token and cost totals from pi-agent.metrics (version 2) ([f46d143](https://github.com/Elven9/pi-agent/commit/f46d1432c4ee4bbd0ca4f5fc3111a1058a0768eb))
* **session-upload:** configure parallel subagent uploads (parallelSubagentUploads) ([587afde](https://github.com/Elven9/pi-agent/commit/587afde78bd12622592244e5485a49e6456c07e1))
* **session-upload:** upload subagent sessions with the leader's ([18d4522](https://github.com/Elven9/pi-agent/commit/18d45221371113e480bbe826c9d56da08f4af540))
* **session-upload:** upload the leader and subagent sessions in parallel ([6ddfd26](https://github.com/Elven9/pi-agent/commit/6ddfd2650ddbc4cb72bdf67b6f9931b65d5a3e0c))
* **subagent:** add each subagent's usage to the leader session as usage entries ([003cb25](https://github.com/Elven9/pi-agent/commit/003cb250e629fd90fc329e8b62c1df607769611c))
* **subagent:** end subagents and list their session files on request ([c02ee4f](https://github.com/Elven9/pi-agent/commit/c02ee4ffc4790e191e9274504da6bc511d66473d))


### Miscellaneous Chores

* remove herdr-session-name extension ([b1caa5d](https://github.com/Elven9/pi-agent/commit/b1caa5d0cb82e30dbfe2faa152ac436b9b278b40))

## [0.16.0](https://github.com/Elven9/pi-agent/compare/v0.15.0...v0.16.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* the sandbox setup is removed.
    - The Docker image (Dockerfile, docker/pi-agent.sh) is gone.
    - The OpenShell setup (openshell/: sandbox policy, cpa provider, sync-project.sh) is gone.
    - config/models.json and config/settings.json are gone, including the compaction overrides (reserveTokens 800000 for the 1M-context models); set them in your own pi settings if you want them.
* the sandbox runner is removed.
    - `pi-agent run` is gone: the wrapper (src/wrapper), the `pi-agent` bin (dist/pi-agent.js), task files and report.json.
    - The runner extension (dist/extension.js) and its `submit_result` tool, result format message and resubmit nudge are gone.
    - The `demo` scenario is removed; use `code-writer` (or another scenario) instead.
    - The tags extension no longer has `--skip-tag-history`; tag uses are always recorded in the tag history.
    - tool-ref no longer excludes `submit_result` by default: `toolRef.exclude` defaults to an empty list.
    - Only dist/scenario-profile.js, dist/subagent.js and dist/agent-docs.js are built; the other extensions load from src/.

### Features

* remove the sandbox image, OpenShell setup and run config ([9127ad8](https://github.com/Elven9/pi-agent/commit/9127ad8bdfb78500bc2a08ac3280c3a7d2e65fdc))
* remove the sandbox runner ([c2f56a5](https://github.com/Elven9/pi-agent/commit/c2f56a5ac0d020226a310a3b00e2a9730744a72e))

## [0.15.0](https://github.com/Elven9/pi-agent/compare/v0.14.0...v0.15.0) (2026-11-25)


### Features

* **code-writer:** require why/how/improved in commit messages ([ae0bf62](https://github.com/Elven9/pi-agent/commit/ae0bf62a684ef0e35c384e0055cb65c5ef3f9907))
* **debugger:** forensic investigation prompt with evidence recording rules ([39f43b4](https://github.com/Elven9/pi-agent/commit/39f43b4106dcb9a65d430bfa6e2c3d43d931e30b))
* **skill-loads:** record each skill load as a pi-agent.skill-load entry ([6d21aa6](https://github.com/Elven9/pi-agent/commit/6d21aa6d73d594204b265bbc0b61cf11ce928e29))
* **subagent:** link subagent sessions to their leader both ways ([5f3877d](https://github.com/Elven9/pi-agent/commit/5f3877dd8a0840c6a52da3a63d314cf0b07cae3a))
* **subagent:** make subagents codemode-only regardless of settings ([4baacf7](https://github.com/Elven9/pi-agent/commit/4baacf74162604fe3446e701e5b31d81969260bf))
* **subagent:** record and show each subagent's cost ([b4e6dba](https://github.com/Elven9/pi-agent/commit/b4e6dba6800fb43b73074733bee4991adabf0d3e))
* **tags:** keep tag history per folder in the agent dir ([97f9bb0](https://github.com/Elven9/pi-agent/commit/97f9bb0a2a94583455b9de6238e6a39ec601e156))

## [0.14.0](https://github.com/Elven9/pi-agent/compare/v0.13.0...v0.14.0) (2026-11-18)


### Features

* **subagent:** allow spawning a general subagent without a scenario ([583b84c](https://github.com/Elven9/pi-agent/commit/583b84c24e11bb0209836728a7c166953ceec030))
* **subagent:** choose a model and thinking level per subagent ([b43924c](https://github.com/Elven9/pi-agent/commit/b43924cbc5d47cdc211c4ac382f113dda38ae191))
* **subagent:** show task and summary as section headers in the /agent panel ([148155f](https://github.com/Elven9/pi-agent/commit/148155feb12eb66033ff283470a7fe5d59ca454f))
* **tags:** group presets in a completion tree and reopen completion on comma ([18bbcd9](https://github.com/Elven9/pi-agent/commit/18bbcd9b1edbc3b04b363ebaddd3952f8d3dbc4a))
* **tags:** offer cwd tag and tags.presets setting in /tags completion ([2ab52d9](https://github.com/Elven9/pi-agent/commit/2ab52d9f4e40b42838454f12b82a0648129f9fdd))

## [0.13.0](https://github.com/Elven9/pi-agent/compare/v0.12.0...v0.13.0) (2026-11-17)


### Features

* keep a session's scenario and project fixed across resumes ([e2dca62](https://github.com/Elven9/pi-agent/commit/e2dca62661f810e2dc7e6ffbc73ecafffb630524))
* **quick-quit:** add /q! to quit without extension shutdown work ([e2be124](https://github.com/Elven9/pi-agent/commit/e2be124ae5da76a5a5fac309e3b83a3b0b51e482))
* record the session scenario and project as session entries ([edde985](https://github.com/Elven9/pi-agent/commit/edde98561f0ba126dd73f65e093678e8051f4623))
* **session-upload:** show an elapsed-time spinner while uploading ([cd22e4b](https://github.com/Elven9/pi-agent/commit/cd22e4b2b542a96aefda59bfeb29a4a6ad1fb2c2))
* **tags:** default to the last segment of the cwd as session tag ([d00238e](https://github.com/Elven9/pi-agent/commit/d00238e381b9bb8da436799b5489ce3b9d2ee5b6))


### Bug Fixes

* register --allow-setup-change in one extension only ([fdee869](https://github.com/Elven9/pi-agent/commit/fdee8697d5b250382a5cefe65764bd3d66f35ebd))
* **session-upload:** skip the upload when an extension aborted the session ([a4c8220](https://github.com/Elven9/pi-agent/commit/a4c8220c7409f6d5338b169a2ea195bef76e4e0c))

## [0.12.0](https://github.com/Elven9/pi-agent/compare/v0.11.0...v0.12.0) (2026-11-16)


### Features

* **go:** add session-parser package for pi session files ([3283243](https://github.com/Elven9/pi-agent/commit/32832436f10b6b9681f617b723fa02a5203c4bc0))
* **session-version:** record the pi-agent release in session files ([c69c4fb](https://github.com/Elven9/pi-agent/commit/c69c4fbed31536fc76c6dafae456ad0bc8568879))
* **worktree:** add worktree_exit tool ([1af59c0](https://github.com/Elven9/pi-agent/commit/1af59c0c633154a0b25c9bcaa148187693a33bc7))

## [0.11.0](https://github.com/Elven9/pi-agent/compare/v0.10.0...v0.11.0) (2026-11-16)


### ⚠ BREAKING CHANGES

* **session-upload:** uploads go to PUT <endpoint>/v1/sessions/<machineId>/<sessionId>; servers serving only /sessions/... reject them.

### Features

* **session-upload:** upload to /v1/sessions ([4949a7e](https://github.com/Elven9/pi-agent/commit/4949a7eb49e1701115ec39f9d9f72c34f5c388d7))
* **subagent:** add a pi RPC child process client ([efcada7](https://github.com/Elven9/pi-agent/commit/efcada7f9c04b2fb26ddbcff6cda94120e83be5c))
* **subagent:** add result records, formatting and the child lifecycle manager ([d721235](https://github.com/Elven9/pi-agent/commit/d721235a344dd80fbb29046db88d4f68417f3ce7))
* **subagent:** add the subagent extension ([a7c7a71](https://github.com/Elven9/pi-agent/commit/a7c7a712717d54ef3f970bb55144cf2a27ae6fbb))
* **subagent:** amber top and bottom rules around result rows instead of a background ([309b48f](https://github.com/Elven9/pi-agent/commit/309b48f407171204962e6f3bdadb669f4f4a424d))
* **subagent:** blank line before the /agent hint in result rows ([06bcd93](https://github.com/Elven9/pi-agent/commit/06bcd93af3b91d2d940293e3746144956780f85c))
* **subagent:** put the /agent hint on its own line at the bottom of result rows ([1ddb67d](https://github.com/Elven9/pi-agent/commit/1ddb67d78f7dfa45c8d4e824c7518fdafa31ca09))
* **subagent:** result rows on a warning-colour block with the accent label ([ee5dac9](https://github.com/Elven9/pi-agent/commit/ee5dac906a94fe2fb3a91c2696ebf0e3686191bd))
* **subagent:** show the running subagents widget in the footer grey ([9269cf0](https://github.com/Elven9/pi-agent/commit/9269cf01ad28678789e2fd572329481587e26eef))
* **subagent:** show the task instead of the summary in result rows, capped with ... ([c43ae58](https://github.com/Elven9/pi-agent/commit/c43ae58bc5e12378117e20198a548df4363d7a8a))
* **subagent:** start children in the leader's entered worktree ([de38b81](https://github.com/Elven9/pi-agent/commit/de38b812c582056578450265bd9a4f6080b43764))
* **subagent:** tell the model about subagents the user starts, and show restarts in results ([4a42625](https://github.com/Elven9/pi-agent/commit/4a426257797d212ee2e528546708a62c171f9ce9))
* **subagent:** warm result label, /agent hint and click instead of expanding, count in the footer cwd line ([9c6749f](https://github.com/Elven9/pi-agent/commit/9c6749ff649b2ab059507bcc02693cb487124828))
* **worktree:** add git worktree extension with worktree_* tools and /worktree ([63145b3](https://github.com/Elven9/pi-agent/commit/63145b3eb56441905bac0e7042caaa0f51a17f92))
* **worktree:** show the entered worktree's branch in front of the footer's cwd ([0be428b](https://github.com/Elven9/pi-agent/commit/0be428bd99f7f8e93508f00cae3efe8b1f25aea9))


### Bug Fixes

* **footer:** install parts set before footerSessionStart in the new session's UI ([22a6cdf](https://github.com/Elven9/pi-agent/commit/22a6cdf88fb937d25bc1a8859cbc86f25a82f0d4))

## [0.10.0](https://github.com/Elven9/pi-agent/compare/v0.9.0...v0.10.0) (2026-11-12)


### Features

* **code-writer:** add a testing policy to the system prompt ([5c1bbd3](https://github.com/Elven9/pi-agent/commit/5c1bbd3646fb72aa00620b95be4adaa17a5d8226))

## [0.9.0](https://github.com/Elven9/pi-agent/compare/v0.8.0...v0.9.0) (2026-11-11)


### Features

* **project:** always add the commands section when a justfile and just are present ([9a9b810](https://github.com/Elven9/pi-agent/commit/9a9b810ca19300d4a122df7891a6f725af8a7d37))
* **project:** append the commands after pi's own context files ([7a72be9](https://github.com/Elven9/pi-agent/commit/7a72be9f6f5886e3d35c28737f8f7be323ef61c2))
* **scenario-profile:** register the scenario's MCP servers; code-writer gets gopls ([1233b8f](https://github.com/Elven9/pi-agent/commit/1233b8fbfcf9aaf3cb14e9b622733f08435b3cd1))
* **scenarios:** MCP server presets, starting with gopls ([5f724dc](https://github.com/Elven9/pi-agent/commit/5f724dcaf6d4e4b49af255c155fe429439109222))
* **skills:** golang skill uses the gopls MCP tools when available ([424def0](https://github.com/Elven9/pi-agent/commit/424def0a1b3cd219cd874251281b3dfd4feca16f))
* **wrapper:** load built-in MCP for scenarios with MCP servers; report mcpServers ([f9ed4fb](https://github.com/Elven9/pi-agent/commit/f9ed4fb57315295b8a0374c27365f672d45e06b9))


### Bug Fixes

* **project:** run each justfile on its own instead of merging them ([26cf28e](https://github.com/Elven9/pi-agent/commit/26cf28eb85423995c9b7d6fe23a9bed4ebf90dc1))
* **project:** skip just commands with a warning when just is not installed ([7295152](https://github.com/Elven9/pi-agent/commit/7295152d53da8fbd41ff07f3072d865028514710))

## [0.8.0](https://github.com/Elven9/pi-agent/compare/v0.7.1...v0.8.0) (2026-11-09)


### Features

* **scenarios:** add debugger scenario that proposes a bug's root cause without changing code ([7a9a6fc](https://github.com/Elven9/pi-agent/commit/7a9a6fc0ddefdedd90cf04ecc2b18ff954ef28cf))
* **scenarios:** debugger can gather facts without a root cause (debugger/v2: findings, optional rootCause) ([0808d7b](https://github.com/Elven9/pi-agent/commit/0808d7b348d39b50597dad35f01f77f01873dd17))
* **tool-ref:** copy a call's output or input to the clipboard from the /ref panel ([952b6f4](https://github.com/Elven9/pi-agent/commit/952b6f4b79de8850242b5aec288775dacfc57f22))

## [0.7.1](https://github.com/Elven9/pi-agent/compare/v0.7.0...v0.7.1) (2026-11-06)


### Bug Fixes

* **scenario-profile:** concise global rules; precedence line only with rules ([d7399bf](https://github.com/Elven9/pi-agent/commit/d7399bf9c71a810dd0b7a9f173dabb2b314d5a49))

## [0.7.0](https://github.com/Elven9/pi-agent/compare/v0.6.0...v0.7.0) (2026-11-06)


### Features

* **project:** read AGENTS.md from the workspace's parent folders too ([bb2f44f](https://github.com/Elven9/pi-agent/commit/bb2f44fedd40b6a08feb2d8b7eae148a330bf545))
* **skills:** add shared pi-agent-usage skill ([e275462](https://github.com/Elven9/pi-agent/commit/e27546257c2e9ef17490c5f872e7cea13dd21d4c))
* **tool-ref:** /ref without arguments pages through all calls, newest first ([1dddebb](https://github.com/Elven9/pi-agent/commit/1dddebbe2468d5d22d66a767ce0eddd7b53af4e4))
* **tool-ref:** shift+←/→ jump to the first/last call in the /ref panel ([c1de05a](https://github.com/Elven9/pi-agent/commit/c1de05a03ad93055cf9b44940d6d55a23a142e17))

## [0.6.0](https://github.com/Elven9/pi-agent/compare/v0.5.0...v0.6.0) (2026-11-04)


### Features

* **activation-hint:** bordered startup widget with the final skills list, cleared on the first prompt ([5de39c2](https://github.com/Elven9/pi-agent/commit/5de39c2dc49beb4244696d351fa24d3dc4476c44))
* **activation-hint:** list the active skills, also without scenario or project ([b4d2b1e](https://github.com/Elven9/pi-agent/commit/b4d2b1e01c1211dd4515a9d6c06fa9ec55cc97aa))
* **agent-docs:** --pi-agent-docs [topic] prints usage docs for agents and exits ([2a24880](https://github.com/Elven9/pi-agent/commit/2a24880b52eb88c80c61693359f9b87640ca648c))
* **agent-docs:** load from the package manifest (personal pi) ([853e3b1](https://github.com/Elven9/pi-agent/commit/853e3b1ae5173d129069b0a55b7aceea1e7f40ec))
* **project:** skills.include in project.yaml, announced with the project ([57fe63a](https://github.com/Elven9/pi-agent/commit/57fe63a163e7b6f17037755b81de50f1281cce47))
* **scenario-profile:** apply the project's skills and announce the active skills ([042a637](https://github.com/Elven9/pi-agent/commit/042a63731050ced3db896bee83c35013f0bfe160))
* **scenario-profile:** skill descriptions in the skills announcement ([45fadc8](https://github.com/Elven9/pi-agent/commit/45fadc80886f2846698681e979f0ef91c45a5cfb))
* **wrapper:** pass the project's skills to sandbox runs, warn about missing ones ([280bd8e](https://github.com/Elven9/pi-agent/commit/280bd8ed2da13ddb3e1a0bf63b4f89a296ba4a3e))

## [0.5.0](https://github.com/Elven9/pi-agent/compare/v0.4.0...v0.5.0) (2026-11-02)


### ⚠ BREAKING CHANGES

* **project:** the "commands" key of project.yaml is removed (it is now an error); move the commands to recipes in a justfile next to project.yaml.
* **project:** "provider" is replaced by "type" in the settings.json "project" entry, and PI_AGENT_PROJECT with a project.yaml now wins over the entry.

### Features

* **herdr-session-name:** herdr CLI calls that never throw ([846c4f6](https://github.com/Elven9/pi-agent/commit/846c4f6fa8d99afc68a9fe68034f7b4dfbf8d8fe))
* **herdr-session-name:** latest-wins sync with generic retry and clear ([acf352c](https://github.com/Elven9/pi-agent/commit/acf352c636b1c7c73a29584dd08a5c9755cfe91a))
* **herdr-session-name:** name helpers for herdr labels ([3a79c50](https://github.com/Elven9/pi-agent/commit/3a79c50670540f044b00f64a2f00f18268c59e8d))
* **herdr-session-name:** show the pi session name in herdr ([154f2ef](https://github.com/Elven9/pi-agent/commit/154f2ef71fee7e17d44d92af07b76bb5df5567f5))
* **project:** project commands are just recipes from the project and workspace justfiles ([f663bed](https://github.com/Elven9/pi-agent/commit/f663bed23e20e6bafa1467a0fb5ef40cb512b742))
* **project:** typed project entry in settings.json, with local folders ([0d5ff8f](https://github.com/Elven9/pi-agent/commit/0d5ff8f09ba1806a6170acab146c7885fceffe50))
* **scenario-profile:** global rules from rules/global.md in a &lt;global_rules&gt; section ([bd814a1](https://github.com/Elven9/pi-agent/commit/bd814a14dd0b7751fec59d987dcee8e9b87d6e1e))
* **scenarios:** add the-sculptor scenario for design discussions ([956367b](https://github.com/Elven9/pi-agent/commit/956367b6a1c60603fb6b7d0c90f1d73bf0a3cab5))
* **scenarios:** scenario rules from rules/&lt;name&gt;.md, embedded as is in &lt;rules&gt; ([b5a83f1](https://github.com/Elven9/pi-agent/commit/b5a83f1c756683ab828f111af0b8fe371c8183f9))
* **tags:** --tags flag and /tags command record session tags ([276bcbb](https://github.com/Elven9/pi-agent/commit/276bcbb41c27f2939eee771a98c869caeaac541d))
* **tags:** shared session tag parsing and session-file reader ([a1f9466](https://github.com/Elven9/pi-agent/commit/a1f9466848c6302643503eb4915ab253c052050e))
* **tags:** show tags left of the cwd in the footer, dimmed like it ([b607ad9](https://github.com/Elven9/pi-agent/commit/b607ad916d155ab24190c0f6fe95d94361601b65))
* **wrapper:** task.json tags recorded in the run's session ([73dc2ca](https://github.com/Elven9/pi-agent/commit/73dc2ca987c8d09927d98807e7ace8223ab8622d))

## [0.4.0](https://github.com/Elven9/pi-agent/compare/v0.3.0...v0.4.0) (2026-10-28)


### Features

* **scenario-profile:** global rules in &lt;rules&gt;, with or without a scenario ([f263133](https://github.com/Elven9/pi-agent/commit/f2631336486ab3d90f91cbd7cf08bf1da14134d2))
* **scenario-profile:** scenarios can set their own rules, first in &lt;rules&gt; ([1ea0c16](https://github.com/Elven9/pi-agent/commit/1ea0c16fe26c495391ba7f36e419037bd6a16f38))

## [0.3.0](https://github.com/Elven9/pi-agent/compare/v0.2.0...v0.3.0) (2026-10-27)


### Features

* **activation-hint:** startup notification when a scenario or project is active ([01bc53e](https://github.com/Elven9/pi-agent/commit/01bc53e9cdec300452eafb4234ad9443f9f8b1ec))
* **context-view:** /context opens a scrollable, highlighted panel split by prompt section ([5bd9520](https://github.com/Elven9/pi-agent/commit/5bd9520d1f4485750fb16cdbdcb42852a0ec0162))
* **skills:** scenarios include external skills by name; others are excluded ([9b2aea9](https://github.com/Elven9/pi-agent/commit/9b2aea9aa106ea2b1e51d3565a40e8d5011e5fc2))


### Bug Fixes

* **context-view:** show the system prompt recorded in the session, not pi's base prompt ([42cfec1](https://github.com/Elven9/pi-agent/commit/42cfec1bf3124a831993c6c1d55098fe8e14afa4))

## [0.2.0](https://github.com/Elven9/pi-agent/compare/v0.1.0...v0.2.0) (2026-10-25)


### Features

* **context-view:** add /context: show the full context setup in every session ([6cc57a6](https://github.com/Elven9/pi-agent/commit/6cc57a622350be51a15bbe2d9cb701cf2ea78b36))
* **docker:** compact the 1M-context models at about 200k tokens ([d5008d8](https://github.com/Elven9/pi-agent/commit/d5008d8601381026693303489f5cb8e08fdb6add))
* installable releases (pi install git:github.com/Elven9/pi-agent@vX.Y.Z) ([f692972](https://github.com/Elven9/pi-agent/commit/f692972a9d50bf474f5b957206d1f63294a32d86))
* **metrics:** add a metrics extension that writes pi-agent.metrics entries to the session ([2121ce0](https://github.com/Elven9/pi-agent/commit/2121ce086cb1ca1d792ac559b63c1d215f0f6c5c))
* **openshell:** add the OpenShell sandbox policy to the image ([f1d7464](https://github.com/Elven9/pi-agent/commit/f1d746446bdcdb9aa75a33e20e9f34a8d582d5fe))
* **openshell:** mount the project folder read-only in OpenShell ([4750b24](https://github.com/Elven9/pi-agent/commit/4750b24266de2d4f62ebe1abe8d268bbe551fb18))
* **project:** add cli_tools to project.yaml ([004d789](https://github.com/Elven9/pi-agent/commit/004d789eaf539c30f4cd03e4bfcfe73b64db2c53))
* **project:** add project.yaml loading and block B rendering ([de6c196](https://github.com/Elven9/pi-agent/commit/de6c1960e51b1a7681c5fcd7f58574b9585c078b))
* **project:** add the project context extension ([8e38522](https://github.com/Elven9/pi-agent/commit/8e38522070c9423bc6963334b737f337b86afc6b))
* **project:** load the project extension in personal pi; --project turns off context files ([ec5f2f8](https://github.com/Elven9/pi-agent/commit/ec5f2f8016a310a2451cf81bbc42e92cfb749f50))
* **project:** remote project from GitHub/GitLab via gh/glab, project_read tool ([e50f392](https://github.com/Elven9/pi-agent/commit/e50f392bc687f319627a8c5c0506c36620454afa))
* **project:** split the system prompt into cached blocks A and B ([9471786](https://github.com/Elven9/pi-agent/commit/94717867abc092ee676fcea740ccb07307839f2e))
* **project:** tell the agent several workflows and docs can apply to one task ([1c01809](https://github.com/Elven9/pi-agent/commit/1c01809c95cf6f5195dfd546c638117204c0d50f))
* **report:** ref field with the tool-ref handle of each call ([28adfa1](https://github.com/Elven9/pi-agent/commit/28adfa1d37e49a02b05d35d8160d583c7bad32e2))
* **report:** report prompt cache misses per request ([ee4862f](https://github.com/Elven9/pi-agent/commit/ee4862fef789a860e7e5122c29bfec6e456ef1a9))
* **runner:** add the runner extension ([2c74870](https://github.com/Elven9/pi-agent/commit/2c74870f1185545fbd015d8da6f74daeeab45b2f))
* **scenario-profile:** add a scenario profile extension for the runner and personal pi ([61dae54](https://github.com/Elven9/pi-agent/commit/61dae54f578b49c6b8796e97e6b27677c18c3928))
* **scenarios:** add a code-writer scenario ([7cdc534](https://github.com/Elven9/pi-agent/commit/7cdc5341efd5aec728df0b77305cd8e206844295))
* **scenarios:** add the work-request-triage scenario ([e0d3c9d](https://github.com/Elven9/pi-agent/commit/e0d3c9d090c26c71ef398aa2b80f09a40c371063))
* **scenarios:** codemode in every scenario, ready for codemode.mode "only" ([f12c7c1](https://github.com/Elven9/pi-agent/commit/f12c7c19c7bf9337e38430abb8c6fd0607a05e1d))
* **scenarios:** load scenario system prompts from Markdown files ([bf5db7c](https://github.com/Elven9/pi-agent/commit/bf5db7cb9a2bcee4886970371ea40cef1de40e44))
* **session-upload:** add a session upload extension for personal pi ([829c7b7](https://github.com/Elven9/pi-agent/commit/829c7b7a0c2a8baa4320964a729c9c567d37815b))
* **shared:** add shared contracts: task, scenarios, result envelope, report ([df2f3de](https://github.com/Elven9/pi-agent/commit/df2f3de98247cba2827609d3d4270c907f6f738e))
* **skills:** add code-writer skills with a golang skill ([18e759c](https://github.com/Elven9/pi-agent/commit/18e759c305193ddc0065a37d4233e1ee0d9a3502))
* **skills:** add skill discovery for shared and scenario skills ([7be3ad1](https://github.com/Elven9/pi-agent/commit/7be3ad1178ceecfe7039b861de8347337bbbdf58))
* **skills:** add skill groups for shared skills organized in folders ([7d40e75](https://github.com/Elven9/pi-agent/commit/7d40e75f91438ecac2c53c8e72a5d8f698a96254))
* **tool-ref:** /ref command to view calls by handle ([cdb142d](https://github.com/Elven9/pi-agent/commit/cdb142d1b8445a74e17ac6a1d0f0908dfa400774))
* **tool-ref:** /ref sections as blocks marking code and its language ([9ee37f6](https://github.com/Elven9/pi-agent/commit/9ee37f69a1aefd950103dc218ebbcf751c60cea3))
* **tool-ref:** /ref viewer pages refs, output first, intent on top ([ce53b8b](https://github.com/Elven9/pi-agent/commit/ce53b8b09a96c6a9d2e0bba1da0c944d63289b64))
* **tool-ref:** codemode scripts and structured results ([fa44a4e](https://github.com/Elven9/pi-agent/commit/fa44a4e6b3be099c0a941607bef745cee7f2c294))
* **tool-ref:** compact codemode rows with intent, handle and duration ([82b3036](https://github.com/Elven9/pi-agent/commit/82b3036c0538b65c723a2302ed49d1d97685078e))
* **tool-ref:** extension with trailers, counter and tools ([c1ebb0d](https://github.com/Elven9/pi-agent/commit/c1ebb0dc7f5c17c02687893ad4e69b30c2a5223d))
* **tool-ref:** guideline to cite tool results inline when reporting to the user ([b5ce9a1](https://github.com/Elven9/pi-agent/commit/b5ce9a18ebc58c069d826060f6dfe4c05eea5900))
* **tool-ref:** handle parsing, resolver and get/grep formatting ([6966b94](https://github.com/Elven9/pi-agent/commit/6966b94c96d785ab3ef58dc83ab9e3cd442758d5))
* **tool-ref:** load tool-ref everywhere, last ([c034f80](https://github.com/Elven9/pi-agent/commit/c034f80641d145950dcee01c063c00ae2bb0855f))
* **tool-ref:** quick summary of /ref calls with toolRef.summaryModel ([13fa821](https://github.com/Elven9/pi-agent/commit/13fa8213ac1e89e70f5e50da612506daa094ce9c))
* **tool-ref:** show /ref in a scrollable overlay panel ([4f26c70](https://github.com/Elven9/pi-agent/commit/4f26c70869fc9e52cf650bf981f2ce820a5fa037))
* **tool-ref:** syntax highlighting and markdown summaries in the /ref viewer ([76a55e4](https://github.com/Elven9/pi-agent/commit/76a55e4fffe5a4e44af4942c90a370376fd85b48))
* **wrapper:** add the wrapper: run pi in JSON mode and write report.json ([746eac1](https://github.com/Elven9/pi-agent/commit/746eac18fe651351bec0f008b2196fdb129c1e9b))
* **wrapper:** port metrics and the tool log to pi's JSON event stream ([50171e9](https://github.com/Elven9/pi-agent/commit/50171e970c369c32bfcf7820c71ab9768c16d3a7))
* **wrapper:** wire --project into the wrapper and the report ([b2e58e2](https://github.com/Elven9/pi-agent/commit/b2e58e2aa88c6e157c0f29bea35e28c6977b5537))


### Bug Fixes

* **project:** show the startup error in the TUI (print it after pi stops the TUI) ([680dbd1](https://github.com/Elven9/pi-agent/commit/680dbd1d1f2f6f3f030df3f909bdb067d8cd0c8c))
* **runner:** also report an unknown scenario on stderr ([ac9974a](https://github.com/Elven9/pi-agent/commit/ac9974ae7e1f2f4c8c64cb0d26d35f6451453b6e))
* **scenario-profile:** restore extension tools' promptGuidelines under a scenario ([40e4969](https://github.com/Elven9/pi-agent/commit/40e4969e27ac8e3a90bd0a50ab611624b079a13d))
* **tool-ref:** blank lines between details, input and output in /ref ([864427d](https://github.com/Elven9/pi-agent/commit/864427da654625fa609bcbdd84124ecb5da17b6f))
* **tool-ref:** hide the trailer when tool results are drawn ([59ac5eb](https://github.com/Elven9/pi-agent/commit/59ac5eb298cf1fdd64c185fe4b2519ec5208a80a))
* **wrapper:** give pi the .md loader hook when the wrapper runs from source ([e288a3a](https://github.com/Elven9/pi-agent/commit/e288a3a640d9ae193ed8786152b7c78fa393c57c))
