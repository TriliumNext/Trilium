# Secrets in scripts
A backend script can keep passwords and access tokens in the <a class="reference-link" href="../Advanced%20Usage/Keyring.md">Keyring</a> with `api.secrets`. It can read them only after you approve its code on the device.

## Using a secret in a script

Backend scripts must be turned on first; see <a class="reference-link" href="Security.md">Security</a>.

1.  Create a <a class="reference-link" href="../Note%20Types/Code.md">Code</a> note of the type _JavaScript (Trilium backend)_.
2.  Add the `#secret=apiToken` [label](../Advanced%20Usage/Attributes/Labels.md) to the note. The label names a secret that the script uses.
3.  Paste this code into the note. A backend script can use `await` only inside an `async` function. The last line shows its errors in the log.
    
    ```javascript
    (async () => {
        api.log(await api.secrets.has("apiToken"));
    })().catch((error) => api.log(error.message));
    ```
4.  Go to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Advanced_. In the _Secrets of scripts_ card, press <span class="tn-icon bx bx-edit"></span> _Set..._ beside `apiToken`. Enter the value and press _Save_. Trilium never shows it again.
5.  Press <span class="tn-icon bx bx-show"></span> _Review_ to read the code. Then press _Approve..._ and confirm. See <a class="reference-link" href="../Advanced%20Usage/Keyring.md">Keyring</a> for how to confirm.
6.  Back in the note, press the <span class="tn-icon bx bx-play"></span> _Execute script_ button. The log below the editor shows `true`. If the script fails with `not-approved` instead, approve it as in step 5.

Now the script can use the secret in a request. Replace the code with the one below, and the URL with the address of your service. The changed code needs a new approval, as in step 5.

```javascript
(async () => {
    const token = await api.secrets.get("apiToken");
    if (token === null) {
        throw new Error("Set the apiToken secret in Options → Advanced.");
    }

    const response = await fetch("https://api.example.com/v1/items", {
        headers: { Authorization: `Bearer ${token}` }
    });
    api.log(response.status);
})().catch((error) => api.log(error.message));
```

`api.secrets` also has `has()`, `getNames()`, `set()` and `delete()`. See the <a class="reference-link" href="Script%20API/Backend%20API.md">Backend API</a>.

## Approvals

*   An approval covers the code and the attributes of every note of the script.
*   After any change to the script, it needs a new approval. Until then, every call of `api.secrets` fails with `not-approved`, and Trilium shows a notification.
*   The badge beside the script shows _Approved_, _Waiting for approval_ or _Changed since approval_.
*   To take an approval back, press <span class="tn-icon bx bx-shield-x"></span> _Withdraw_.
*   Secrets and approvals belong to one device. A script that runs on the server and on a desktop needs its secrets and its approval on each.
*   A script with a [protected note](../Basic%20Concepts%20and%20Features/Notes/Protected%20Notes.md) can be approved only while the protected session is open. On a server, this works only with `TRILIUM_KEYRING_CONFIRMATION=page`.

## Sending a secret to one service

A secret can be tied to one service. Then `api.secrets.fetch()` sends requests to that service with the secret in them, so your script doesn't have to read the secret.

1.  In the dialog of the secret, turn on _Send it with api.secrets.fetch()_.
2.  Enter the _Origin_ of the service, such as `https://api.example.com`.
3.  Choose where the secret goes: a header, by default `Authorization` with the `Bearer` prefix, or a query parameter.
4.  Optionally, limit it to a _Path prefix_ and to some _Methods_.

Then send requests like this:

```javascript
(async () => {
    const response = await api.secrets.fetch("apiToken", {
        path: "/v1/items",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Sent from Trilium" })
    });
    api.log(response.status, response.body);
})().catch((error) => api.log(error.message));
```

*   `fetch()` refuses a request to another origin, outside the path prefix, or with another method. It doesn't follow redirects.
*   These limits apply to `fetch()` only. Approved code can still read the secret with `api.secrets.get()`.
*   To change the destination, press <span class="tn-icon bx bx-edit"></span> _Replace..._ and enter the value again.

## Limitations

*   Only backend scripts can use `api.secrets`. Code that a frontend script runs with `api.runOnBackend()` can't use it either.
*   A secret holds up to 64 KiB, and a script up to 50 secrets.
*   `fetch()` sends up to 60 requests a minute, and waits up to 30 seconds for each.
*   An approved script can do anything with a value it reads, such as log it. Approve only code that you trust.
*   The approval stops a changed script from reading your secrets. It doesn't stop malicious backend code, which can reach everything that Trilium can.