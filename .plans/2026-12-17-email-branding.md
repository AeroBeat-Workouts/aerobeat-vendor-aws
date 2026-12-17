# Approved email branding · aerobeat-web-ui-ljri / web-ui #407

Owner session-0431cf64-bf11-48b1-b196-bea9b6d29769. Derrick approved December 17 revision 1. Base 153706c. Use paired service renderer for setup relay and staged Cognito verification template. Keep attachment and plain text intact. Test MIME, provider tokens and synthetic renders. No sends; backend owner deploys and checks health. Provider change requires separate approval. See paired service plan for rendering evidence and web-ui plan for structural fidelity anchors.

Local checks: 20 AWS cases passed including decoded setup MIME and unchanged attachment. The verification script emitted a 2,567-character HTML template with one code placeholder. The live notification check was syntax checked only; running it would send mail. Hosted settings remain default Cognito delivery, confirmation by code and verified email recovery. Roll out the service and standalone relay together, not the provider template.
