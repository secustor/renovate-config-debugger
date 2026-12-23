# Versioning modules that misread or miswrite a version

Seen on Renovate 45.44.5. Tell the user which version this was seen on, and do
not claim that it still applies to a newer one.

| versioning  | input                                                 | result                                                                       |
| ----------- | ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| `nuget`     | `17.*` updated to 17.14.1                             | writes `17.1*`                                                               |
| `maven`     | `[1.0,2.0]` widened to 2.3.4                          | writes `[2.3,2.4]`, which drops the old range                                |
| `debian`    | `trixie-20261020` to `trixie-20261027`                | computes `13`, then skips it as a downgrade: no update                       |
| `composer`  | does `2.4.7-p1` satisfy `^2.4`?                       | no, so an update inside that range does not see it                           |
| `apk`       | is `1.0_beta10` newer than `1.0_beta9`?               | no, so the update is not offered                                             |
| `hashicorp` | `~> 4.69` with `rangeStrategy: "widen"`               | throws "invalid npm constraint"                                              |
| `hashicorp` | any constraint with `!=`, such as `~> 5.0, != 5.71.0` | invalid, so the dependency is skipped with `invalid-value`: no update at all |

For `!=` in a Terraform constraint, set `versioning: "ruby"` for that provider: it
reads `~>` and `!=` the same way and keeps the exclusion. Or remove `!=` from the
constraint and exclude the version with `allowedVersions`, for example
`"!/^5\\.71\\.0$/"`; Terraform itself then no longer excludes it.
