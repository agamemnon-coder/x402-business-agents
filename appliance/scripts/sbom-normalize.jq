# SPDX-License-Identifier: MIT
# The appliance's bill of materials made a function of the image alone (appliance/scripts/sbom.sh; P06-044): Trivy writes
# a random serial number, the time of the run and random UUIDs as the references of components without a package URL. A
# second builder's bill would differ in those every time, and the independent rebuild would never match. Gone: the
# serial number and the time. A UUID reference becomes "<type>:<name>", numbered when two are the same; every place that
# names it follows. Components and dependencies are sorted.
def uuid: test("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
del(.serialNumber, .metadata.timestamp)
| ([.metadata.component, .components[]?] | map(select((.["bom-ref"] // "") | uuid))
    | map({ref: .["bom-ref"], name: "\(.type):\(.name)", version: (.version // "")}) | sort_by(.name, .version)
    | group_by(.name) | map(to_entries | map({key: .value.ref, value: (if .key == 0 then .value.name else "\(.value.name):\(.key + 1)" end)})) | add // [] | from_entries) as $map
| walk(if type == "string" and uuid and $map[.] then $map[.] else . end)
| if .components then .components |= sort_by(.["bom-ref"] // .purl // .name, .name, .version) else . end
| if .dependencies then .dependencies |= (map(if .dependsOn then .dependsOn |= sort else . end) | sort_by(.ref)) else . end
