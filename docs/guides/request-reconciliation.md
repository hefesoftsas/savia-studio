# Bidirectional reconciliation in Savia Requests

Open **Integraciones → Workflows → Reconciliar proveedor local con Studio**.
Select the collection and a unique editable key. The local provider is a
synthetic JSON array. Studio operations use the current session and can
modify real records in the selected workspace. Use a disposable collection.

1. Enter synthetic rows with scalar keys and editable, non-sensitive fields.
   **Guardar proveedor local** saves them in your encrypted workspace.
2. Choose **Leer registros de Studio**, then **Comparar**. A key present on
   one side defaults to copying it to the other. Differing rows default to
   omission. Review the affected fields and select the direction per key.
   Duplicate or missing keys block planning. Missing rows do not imply deletion.
3. Choose **Revisar plan** and **Confirmar sincronización**. The client checks
   the current record identity and version before updating it. Studio enforces
   permissions and unique keys. The recovery journal records progress after
   each successful operation. A stale private workspace revision returns HTTP
   409 to prevent two sessions from overwriting the same recovery state.
4. Return to the same collection and key after an interruption. Review current
   records and choose **Revertir sincronización** to undo confirmed changes in
   reverse order. A later edit or replacement record stops rollback. Recompare
   before retrying. A completed run keeps one recovery point until you reverse
   it or choose **Cerrar punto de recuperación**.

Each collection and key has its own state per organization and user. The
client reads at most 25 pages of 200 records. Keep the synthetic data and
the entire recovery journal below the private workspace limit of 512,000
bytes. Use smaller batches for wide records. An interrupted connection after
a Studio write and before acknowledgement can leave an uncertain operation.
Inspect the original record and the private journal before repeating that
operation. Rollback covers confirmed record writes only. It cannot undo
separate automation side effects. The simulated provider uses no external
credentials and does not contact external APIs.
