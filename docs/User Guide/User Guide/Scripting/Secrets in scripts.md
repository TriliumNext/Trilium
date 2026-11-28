# Secrets in scripts
A backend script can keep passwords, access tokens and other secrets in the <a class="reference-link" href="../Advanced%20Usage/Keyring.md">Keyring</a> of the device it runs on, through `api.secrets`. A script can use its secrets only once you approved its code on that device, so a change to the script, or a note that someone else wrote, cannot read them.

Secrets and approvals belong to one device. A script that runs on the server and on a desktop needs its secrets set and its code approved on each of them.

## Naming the secrets of a script

For each secret that a script uses, add an owned `#secret` label to the script's note, with the name of the secret as its value, for example `#secret=apiToken`. Names use letters, digits, `_`, `.`, `:` and `-`. The secrets belong to the script's note, so two scripts can use the same name for different secrets.

## Setting a secret

1.  Go to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Advanced_ and find the script in the _Secrets of scripts_ card. A script is listed once it has a `#secret` label or a stored secret, or once it called `api.secrets`.
2.  Press the <span class="tn-icon bx bx-edit"></span> _Set..._ button beside the name of the secret, or <span class="tn-icon bx bx-plus"></span> _Add a secret..._ for a secret without a label.
3.  Enter the _Value_ and press _Save_. Trilium never shows the value again.

A script can also store a secret itself with `api.secrets.set()`.

## Approving the script

A script reads its secrets only while the code that runs is the code you approved on this device:

1.  Press the <span class="tn-icon bx bx-show"></span> _Review_ button to read the code and the attributes of every note of the script.
2.  Press _Approve..._ and confirm the approval as described in <a class="reference-link" href="../Advanced%20Usage/Keyring.md">Keyring</a>.

The badge beside the script shows _Approved_, _Waiting for approval_ or _Changed since approval_. Any change to the code or the attributes of the script's notes needs a new approval. To take an approval back, press the <span class="tn-icon bx bx-shield-x"></span> _Withdraw_ button.

Until the script is approved, every call of `api.secrets` rejects with the error `not-approved`, and Trilium raises a notification about the script. A script whose code includes a [protected note](../Basic%20Concepts%20and%20Features/Notes/Protected%20Notes.md) can be approved only while the protected session is open, and not with the code that a server prints on its output.

## Using a secret

```javascript
const token = await api.secrets.get("apiToken");
if (token === null) {
    throw new Error("Set the apiToken secret in Options → Advanced.");
}

const response = await fetch("https://api.example.com/v1/items", {
    headers: { Authorization: `Bearer ${token}` }
});
api.log(response.status);
```

`api.secrets` also has `has()`, `getNames()`, `set()` and `delete()`; see the <a class="reference-link" href="Script%20API/Backend%20API.md">Backend API</a>. Code that a frontend script runs with `api.runOnBackend()` cannot use `api.secrets`.

### Sending a secret to one service

A secret can have a destination, so that `api.secrets.fetch()` adds it to the requests for that service. In the dialog of the secret, turn on _Send it with api.secrets.fetch()_, enter the _Origin_ of the service, such as `https://api.example.com`, and choose where the secret goes: a header, by default `Authorization` with the `Bearer` prefix, or a query parameter. A _Path prefix_ and _Methods_ narrow it further.

```javascript
const response = await api.secrets.fetch("apiToken", {
    path: "/v1/items",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Sent from Trilium" })
});
api.log(response.status, response.body);
```

`fetch()` refuses a request outside the origin, the path prefix or the methods of the destination, and doesn't follow redirects. To change the destination, set the secret again with its value.