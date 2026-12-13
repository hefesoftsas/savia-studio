# Savia Requests import and code export

Open a request step and choose **Importar** to add steps from a cURL command,
Postman v2 collection or OpenAPI/Swagger document. Paste the content or select
a local file, then choose **Revisar importación**. Review the step count, URLs
and omissions before choosing **Agregar pasos**. Import appends the reviewed
steps or replaces an untouched starter step. Review the result before saving.

The importer removes recognized credentials from URL query parameters,
username/password URL fields, headers, form fields and JSON object fields. Unsupported
bodies are omitted. cURL shell syntax is never executed. For cURL
commands using `-G` or `--get`, data options become query parameters. Repeated
data options retain their original order. `--data-urlencode` encodes
the supplied value. Review the preview because unsupported options and payload
formats may be omitted or require manual adjustment.

Choose **Generar código** to view a cURL, Python or JavaScript example for the
current step. Recognized credentials are removed from generated output. Review
the result and replace any placeholders before using it. Generated code is
displayed locally and is not run by Savia Requests.
