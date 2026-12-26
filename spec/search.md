# Search and filter

The search and the filter in **Edit view** follow the same rules. Each row of a table is run in both, in a real browser.

| Term   | Means                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------ |
| text   | Looked for in a spark's name, URL and labels, in any case                                        |
| label  | A label of a spark, by its whole name, in any case                                               |
| chip   | A text or label taken over. Its icon says what it does: 🔍 text, + with this label, − without it |
| offers | The list below the field. The first one is what Enter takes; see What is offered                 |

## Examples

| Spark    | Labels    |
| -------- | --------- |
| Alpha    | news      |
| Beta     | web       |
| Gamma    | news, web |
| Delta    |           |
| Web tips | help      |

A label without a spark: `a web page`

## What Enter makes of what's typed

| Rule | Typed      | Chip        | Finds                               |
| ---- | ---------- | ----------- | ----------------------------------- |
| S1   | `foo`      | 🔍 foo      | nothing                             |
| S2   | `alp`      | 🔍 alp      | Alpha                               |
| S3   | `web`      | 🔍 web      | Beta, Gamma, Web tips               |
| S4   | `web tips` | 🔍 web tips | Web tips                            |
| S5   | `a,b`      | 🔍 a,b      | nothing                             |
| S6   | `+web`     | + web       | Beta, Gamma                         |
| S7   | `+WEB`     | + web       | Beta, Gamma                         |
| S8   | `+ web`    | + web       | Beta, Gamma                         |
| S9   | `+ne`      | + news      | Alpha, Gamma                        |
| S10  | `+bar`     | + bar       | nothing                             |
| S11  | `-web`     | − web       | Alpha, Delta, Web tips              |
| S12  | `-ne`      | − news      | Beta, Delta, Web tips               |
| S13  | `-baz`     | − baz       | Alpha, Beta, Delta, Gamma, Web tips |
| S14  | `-node.js` | − node.js   | Alpha, Beta, Delta, Gamma, Web tips |

## Several chips

A spark is found when it fits all of them (in Edit view: **Match all**). What's a chip already isn't added again: Enter then only empties the field.

| Rule | Steps                             | Chips                | Finds                  |
| ---- | --------------------------------- | -------------------- | ---------------------- |
| S20  | add `foo`, add `+bar`, add `-baz` | 🔍 foo, + bar, − baz | nothing                |
| S21  | add `+web`, add `+news`           | + web, + news        | Gamma                  |
| S22  | add `+web`, add `-news`           | + web, − news        | Beta                   |
| S23  | add `+web`, add `gam`             | + web, 🔍 gam        | Gamma                  |
| S24  | add `web`, add `+web`             | 🔍 web, + web        | Beta, Gamma            |
| S25  | add `+web`, add `-web`            | − web                | Alpha, Delta, Web tips |
| S26  | add `tips`, add `web`             | 🔍 tips, 🔍 web      | Web tips               |
| S27  | add `web`, add `web`              | 🔍 web               | Beta, Gamma, Web tips  |
| S28  | add `+web`, add `+web`            | + web                | Beta, Gamma            |
| S29  | add `-web`, add `+web`            | + web                | Beta, Gamma            |

## Changing chips

| Rule | Steps                                              | Chips         | Finds                  |
| ---- | -------------------------------------------------- | ------------- | ---------------------- |
| S30  | add `+web`, click `web`                            | − web         | Alpha, Delta, Web tips |
| S31  | add `-web`, click `web`                            | + web         | Beta, Gamma            |
| S32  | add `alp`, click `alp`                             | 🔍 alp        | Alpha                  |
| S33  | add `+web`, add `-news`, click `web`               | − web, − news | Delta, Web tips        |
| S34  | add `+web`, add `-news`, remove `web`              | − news        | Beta, Delta, Web tips  |
| S35  | add `+web`, add `-news`, press Backspace           | + web         | Beta, Gamma            |
| S36  | add `+web`, add `-news`, click `web`, press Delete | − news        | Beta, Delta, Web tips  |

## What is offered

The search offers the web after these, last. The exceptions: a typed URL, and an engine called by its keyword (`@wikipedia foo`), come first and Enter takes them (rules O42 to O44 in [open.md](open.md)).

| Rule | Steps      | Typed  | Offers                    | Enter takes  |
| ---- | ---------- | ------ | ------------------------- | ------------ |
| S40  |            | `foo`  | 🔍 foo                    | 🔍 foo       |
| S41  |            | `web`  | 🔍 web                    | 🔍 web       |
| S42  |            | `+we`  | + web, + a web page, + we | + web        |
| S43  |            | `-we`  | − web, − a web page, − we | − web        |
| S44  |            | `+web` | + web, + a web page       | + web        |
| S45  |            | `+bar` | + bar                     | + bar        |
| S46  | add `web`  | `web`  | nothing                   | nothing      |
| S47  | add `+web` | `+web` | + a web page              | nothing      |
| S48  | add `+web` | `-web` | − web, − a web page       | − web        |
| S49  | add `+web` | `+we`  | + a web page, + we        | + a web page |
