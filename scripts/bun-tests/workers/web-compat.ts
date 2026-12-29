// Bun adds a charset to parsed text/plain file parts. Workerd preserves the
// original media type, which matters for the API's exact upload allowlist.
function normalizeForm(form: FormData): FormData {
  const normalized = new FormData();
  for (const [key, value] of form) {
    if (
      typeof value !== "string" &&
      value.type === "text/plain;charset=utf-8"
    ) {
      normalized.append(
        key,
        new File([value], value.name, {
          type: "text/plain",
          lastModified: value.lastModified,
        }),
      );
    } else {
      normalized.append(key, value);
    }
  }
  return normalized;
}
const requestFormData = Request.prototype.formData;
Request.prototype.formData = async function () {
  return normalizeForm(await requestFormData.call(this));
};
const responseFormData = Response.prototype.formData;
Response.prototype.formData = async function () {
  return normalizeForm(await responseFormData.call(this));
};
