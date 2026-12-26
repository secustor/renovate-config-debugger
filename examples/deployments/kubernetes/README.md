# Kubernetes

Runs the app as a non-root Deployment with a Service. The pods meet the
`restricted` [Pod Security Standard](https://kubernetes.io/docs/concepts/security/pod-security-standards/).
From this directory:

```bash
kubectl create namespace renovate-config-debugger
kubectl apply -n renovate-config-debugger -k .
kubectl port-forward -n renovate-config-debugger svc/renovate-config-debugger 8080:80
```

The app is then on <http://localhost:8080>.

## Publish it with the Gateway API (optional)

This needs a cluster with the
[Gateway API](https://gateway-api.sigs.k8s.io/) and an existing `Gateway`, which
also terminates TLS.

1. In [`httproute.yaml`](httproute.yaml), set `parentRefs` to your Gateway and
   `hostnames` to your hostname.
2. In [`kustomization.yaml`](kustomization.yaml), uncomment `httproute.yaml`.
3. Run the `kubectl apply` command again.

If you use an Ingress instead, point it at port 80 of the Service.

## Sign in with GitHub (optional)

Sign-in needs your own GitHub App and the proxy in
[`oauth-proxy.yaml`](oauth-proxy.yaml). The browser calls the proxy directly, so
both the app and the proxy need a public HTTPS hostname.

1. Create the GitHub App as described in the
   [provisioning guide](../../../packages/oauth-worker/README.md#provisioning).
2. Store its client secret (this prompts for it, which keeps it out of your
   shell history):

   ```bash
   read -rs CLIENT_SECRET
   printf %s "$CLIENT_SECRET" | kubectl create secret generic renovate-config-debugger-oauth-proxy \
     -n renovate-config-debugger --from-file=client-secret=/dev/stdin
   ```

3. In `oauth-proxy.yaml`, set `GITHUB_CLIENT_ID` and `ALLOWED_ORIGINS`.
4. In [`app.yaml`](app.yaml), uncomment `env` and set both values.
5. In [`kustomization.yaml`](kustomization.yaml), uncomment `oauth-proxy.yaml`.
6. To publish the proxy with the Gateway API, edit
   [`oauth-proxy-httproute.yaml`](oauth-proxy-httproute.yaml) like the app's
   route and uncomment it too.
7. Run the `kubectl apply` command again.

The [root README](../../../README.md#self-hosting-docker) lists every variable.
