# Search and filter

The search and the filter in **Edit view** follow the same rules. Each row of a table is run in both, in a real browser; only the last table is for the search alone. The dialogs that only add labels follow them too, without a sign (rules L54 to L61 in [labels.md](labels.md)).

Enter takes exactly what's typed, never a longer label that starts so or has it in its name. A longer one is taken with the mouse, with the arrow keys and Enter, or completed first.

| Term   | Means                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------ |
| text   | Looked for in a spark's name, URL and labels, in any case                                        |
| label  | A label of a spark, by its whole name, in any case                                               |
| chip   | A text or label taken over. Its icon says what it does: 🔍 text, + with this label, − without it |
| offers | The list below the field. What's typed comes first and is what Enter takes; see What is offered  |

## Examples

| Spark    | Labels    |
| -------- | --------- |
| Alpha    | news      |
| Beta     | web       |
| Gamma    | news, web |
| Delta    |           |
| Web tips | help      |

A label without a spark: `a web page`. A view, and a label called the same: `Mine`

## What Enter makes of what's typed

| Rule | Typed       | Chip        | Finds                               |
| ---- | ----------- | ----------- | ----------------------------------- |
| S1   | `foo`       | 🔍 foo      | nothing                             |
| S2   | `alp`       | 🔍 alp      | Alpha                               |
| S3   | `web`       | 🔍 web      | Beta, Gamma, Web tips               |
| S4   | `web tips`  | 🔍 web tips | Web tips                            |
| S5   | `a,b`       | 🔍 a,b      | nothing                             |
| S6   | `+web`      | + web       | Beta, Gamma                         |
| S7   | `+WEB`      | + web       | Beta, Gamma                         |
| S8   | `+ web`     | + web       | Beta, Gamma                         |
| S9   | `+ne`       | + ne        | nothing                             |
| S10  | `+bar`      | + bar       | nothing                             |
| S11  | `-web`      | − web       | Alpha, Delta, Web tips              |
| S12  | `-ne`       | − ne        | Alpha, Beta, Delta, Gamma, Web tips |
| S13  | `-baz`      | − baz       | Alpha, Beta, Delta, Gamma, Web tips |
| S14  | `-node.js`  | − node.js   | Alpha, Beta, Delta, Gamma, Web tips |
| S80  | `web;news`  | 🔍 web;news | nothing                             |
| S81  | `+web;news` | + web;news  | nothing                             |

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

After a sign: the label as typed, whether there is one or not, then those that start so, then those with it in their name. What's a chip already isn't offered again. A sign alone offers every label and Enter takes none, unless one is called just `+` or `-`.

The search offers the web after these, last. The exceptions: a typed URL, and an engine called by its keyword (`@wikipedia foo`), come first and Enter takes them (rules O42 to O44 in [open.md](open.md)).

| Rule | Steps                                | Typed  | Offers                    | Enter takes |
| ---- | ------------------------------------ | ------ | ------------------------- | ----------- |
| S40  |                                      | `foo`  | 🔍 foo                    | 🔍 foo      |
| S41  |                                      | `web`  | 🔍 web                    | 🔍 web      |
| S42  |                                      | `+we`  | + we, + web, + a web page | + we        |
| S43  |                                      | `-we`  | − we, − web, − a web page | − we        |
| S44  |                                      | `+web` | + web, + a web page       | + web       |
| S45  |                                      | `+bar` | + bar                     | + bar       |
| S46  | add `web`                            | `web`  | nothing                   | nothing     |
| S47  | add `+web`                           | `+web` | + a web page              | nothing     |
| S48  | add `+web`                           | `-web` | − web, − a web page       | − web       |
| S49  | add `+web`                           | `+we`  | + we, + a web page        | + we        |
| S50  | add `+web`, add `+news`, add `+Mine` | `+`    | + a web page, + help      | nothing     |

## Taking a longer label

Tab completes what's typed after a sign, and so does the Right arrow at the end of the text: to the offer highlighted if its name is longer, else to the first longer label offered. The sign stays. Enter then takes it.

| Rule | Steps                                                       | Chips        | Finds                 |
| ---- | ----------------------------------------------------------- | ------------ | --------------------- |
| S51  | type `+ne`, press Tab, press Enter                          | + news       | Alpha, Gamma          |
| S52  | type `-ne`, press Tab, press Enter                          | − news       | Beta, Delta, Web tips |
| S53  | type `+ne`, press Right, press Enter                        | + news       | Alpha, Gamma          |
| S54  | type `+ne`, press Down, press Enter                         | + news       | Alpha, Gamma          |
| S55  | type `+we`, press Down, press Down, press Tab, press Enter  | + a web page | nothing               |
| S56  | type `+ne`, press Enter, type `+ne`, press Tab, press Enter | + ne, + news | nothing               |

Tab with nothing to complete moves the focus on. Shift, Ctrl or Alt with it never completes. Space, comma and semicolon are characters like any other.

| Rule | Steps                                         | Field         | Focus    |
| ---- | --------------------------------------------- | ------------- | -------- |
| S57  | type `+ne`, press Tab                         | `+news`       | stays    |
| S58  | type `+ne`, press Right                       | `+news`       | stays    |
| S59  | type `+we`, press Down, press Down, press Tab | `+a web page` | stays    |
| S60  | type `+ne`, press Left, press Right           | `+ne`         | stays    |
| S61  | type `+bar`, press Tab                        | `+bar`        | moves on |
| S62  | type `+bar`, press Right                      | `+bar`        | stays    |
| S63  | type `ne`, press Tab                          | `ne`          | moves on |
| S64  | type `ne`, press Right                        | `ne`          | stays    |
| S65  | type `+`, press Enter                         | `+`           | stays    |
| S66  | type `-`, press Enter                         | `-`           | stays    |
| S67  | type `+`, press Tab                           | `+a web page` | stays    |

A longer label is also taken by a click in the list.

| Rule | Steps      | Click  | Chips  | Finds                 |
| ---- | ---------- | ------ | ------ | --------------------- |
| S82  | type `+ne` | `news` | + news | Alpha, Gamma          |
| S83  | type `-ne` | `news` | − news | Beta, Delta, Web tips |

After `-` only excluding is offered, whatever a label is called.

| Rule | Also a label | Steps | Typed | Offers    | Enter takes |
| ---- | ------------ | ----- | ----- | --------- | ----------- |
| S84  | `-x`         |       | `-x`  | − -x, − x | − -x        |

## What the page shows in the search

The sparks found, by name. While a label is typed, the page shows what the chips find; once there's one called so, or one is highlighted with the arrow keys, what Enter would find. Views and labels are found by their name too, and shown as tiles, as long as no label is a chip.

| Rule | Steps                                        | Sparks                              | Views and labels                        |
| ---- | -------------------------------------------- | ----------------------------------- | --------------------------------------- |
| S70  | type `e`                                     | Alpha, Beta, Delta, Gamma, Web tips | Mine, a web page, help, Mine, news, web |
| S71  | type `web`                                   | Beta, Gamma, Web tips               | a web page, web                         |
| S72  | add `web`                                    | Beta, Gamma, Web tips               | a web page, web                         |
| S73  | type `mine`                                  | nothing                             | Mine, Mine                              |
| S74  | add `+web`, type `e`                         | Beta, Gamma                         | nothing                                 |
| S75  | type `+ne`                                   | Alpha, Beta, Delta, Gamma, Web tips | nothing                                 |
| S76  | add `+web`, type `+ne`                       | Beta, Gamma                         | nothing                                 |
| S77  | add `+web`, type `+news`                     | Gamma                               | nothing                                 |
| S78  | add `+web`, type `+ne`, press Down           | Gamma                               | nothing                                 |
| S79  | add `+web`, type `+ne`, press Down, press Up | Beta, Gamma                         | nothing                                 |

The search finds the sparks of all views, whichever is open.

| Rule | Open   | Steps      | Sparks                | Views and labels |
| ---- | ------ | ---------- | --------------------- | ---------------- |
| S85  | `news` | type `web` | Beta, Gamma, Web tips | a web page, web  |
