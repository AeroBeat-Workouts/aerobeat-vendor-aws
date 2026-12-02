# Register AeroBeat's US toll-free SMS number

**Ready for Derrick to fill in the AWS form**, with actual public-build screenshots attached (2026-12-02). This does not request a number, submit a registration, certify carrier approval, or turn on sending. One disclosure caveat remains: the captured consent screen does not show Terms/Privacy links; do not claim those links are shown there. Their public URLs are provided below.

**Region: US East (N. Virginia), us-east-1.** The AeroBeat API runs there. Keep SMS sending off until registration, consent evidence, and inbound STOP/HELP handling are ready.

## 1. Open the number request

In AWS End User Messaging SMS, choose **Request originator**, United States, **toll-free**, and SMS. Follow the console's registration link. Labels may vary between the number-request and registration screens. Review the displayed number rental and message charges before confirming.

## 2. Business details

| Field | Value |
|---|---|
| Legal business name | Gambit Games LLC |
| Product / brand | AeroBeat |
| Website | https://www.aerobeat-workouts.com/ |
| Contact email | aerobeat.workouts@gmail.com |
| Business address | **Derrick fills this in privately in AWS.** |
| Contact person / phone | **Derrick fills these in privately in AWS.** |
| Registration / tax identifiers, if requested | **Derrick fills these in privately; do not put them in this document.** |

## 3. Messaging use case — paste this

> AeroBeat is a webcam and VR fitness rhythm game operated by Gambit Games LLC. We send non-marketing friend activity alerts only to signed-in adult athletes who separately opt in to SMS and verify their phone number with a one-time code. Alerts cover new friend requests and an earned referral subscription credit. SMS is optional and not required to use AeroBeat. Recurring alerts are limited to one per day and three per week per athlete. Messages contain no other athlete's handle. STOP opts out; HELP provides support contact details. We do not buy, rent, or share recipient lists.

Use the closest **account notifications / informational alerts** category offered by the form. Do not describe this as bulk marketing. Only claim inbound handling is operational when its production webhook has actually been verified.

## 4. Opt-in method and workflow — paste this

Select **Digital form / website** (not consent by scanning a QR alone).

> A signed-in adult athlete opens AeroBeat's Friends notification settings, enters their US mobile number, and affirmatively selects SMS consent. The consent control is not preselected. The screen explains the brand, maximum frequency, possible message/data charges, STOP and HELP, and that consent is not required to use the game. The athlete requests a six-digit verification code and enters that code in the game. Recurring SMS stays off until verification succeeds. The athlete can turn SMS off in settings or reply STOP. Teen accounts cannot enable SMS. Our Terms and Privacy Policy are available at the public URLs supplied in this application. The current captured consent screen does not itself show those links.

**Exact current server consent copy:**

> Text me AeroBeat friend alerts. Up to 3 msgs/week. Msg & data rates may apply. Reply STOP to cancel, HELP for help. Consent is not required to use AeroBeat.

Before submitting, compare the screenshot and actual UI to this description. If a disclosure or link is absent, fix it rather than claiming it is present. A phone-number field alone is not consent.

### Screenshot evidence — required before submission

Actual captures from published `/review/integration/`, build963ad1d (not mockups):

- Initially unchecked: [sms-consent-unchecked.png](sms-registration-evidence/sms-consent-unchecked.png)
- Explicitly checked with a test number: [sms-consent-checked.png](sms-registration-evidence/sms-consent-checked.png)
- Code-entry/no-send state: [sms-consent-code.png](sms-registration-evidence/sms-consent-code.png)

Upload these copies; each PNG is below400KB (168KB,169KB,164KB respectively). They preserve1280×720 dimensions and all UI content; only palette compression was applied. Reviewed for legibility. The original full-color sources remain in `aerobeat-web-assembly-friends-ui/.tmp/integration-e2e/public-20261202-202310/` under the same basenames. Do not use the older `28-notifications-sms-flat.jpg` mockup.

Friends Lead's actual public runner passed27/27; all3 states match their candidate captures0.00%. The unchecked box starts empty. The code state honestly says no text was sent and delivery awaits registration. This proves the published opt-in UI, not SMS delivery, successful phone verification, or inbound STOP/HELP. No real athlete phone number appears. Terms/Privacy links are not visible in these screenshots; disclose that rather than inventing evidence. If AWS requires links on the consent screen, update that UI and recapture before submitting.

## 5. Three sample messages — paste each separately

1. **Phone verification:** `AeroBeat code: 123456. Reply STOP to opt out.`
2. **Friend request alert:** `AeroBeat: you have a new friend request. Reply STOP to opt out.`
3. **Referral credit alert:** `AeroBeat: a friend you invited subscribed, so you've earned a free month. Reply STOP to opt out.`

`123456` is an example code, not a live credential. These samples match the existing server templates. The verification code is sent during opt-in; the three-per-week cap applies to recurring alerts, not to the verification step.

**HELP response:**

> AeroBeat friend alerts. Help: aerobeat.workouts@gmail.com. Reply STOP to opt out.

## 6. Estimated monthly volume

**Initial planning estimate: 1,000 SMS per month.** This is an estimate, not measured demand or an AWS quota. It assumes about 75 opted-in adults × up to 13 recurring alerts/month, with a small allowance for verification messages. Choose the closest suitable console volume tier and increase it later based on actual usage. If the initial launch expects materially more recipients, revise this estimate before submitting.

## 7. Policies and final checks

- Privacy: https://www.aerobeat-workouts.com/legal/privacy/
- Terms: https://www.aerobeat-workouts.com/legal/terms/
- Consent checkbox is separate, affirmative, and initially off.
- Adult-only SMS restriction applies; birthday changes to teen disable SMS.
- Actual screenshots show consent disclosures. Review the missing on-screen policy-link caveat above before submitting.
- Test inbound STOP and HELP on the provisioned originator before enabling recurring messages.
- Complete the business/contact/address fields privately in AWS.
- Keep both notification sending settings off during registration. SES email approval is separate from toll-free SMS registration.
- Review all fields, submit in AWS yourself, and record the registration's status. No promise of approval time is made here.

## AWS references

- [Request a phone number](https://docs.aws.amazon.com/sms-voice/latest/userguide/phone-numbers-request.html)
- [US toll-free registration form](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-tfn-register.html)
- [Opt-in requirements checklist](https://docs.aws.amazon.com/sms-voice/latest/userguide/registration-help-quickstart.html)

Prepared 2026-12-02 from the approved use case, server consent/templates in `src/domain/notify.js`, and AWS documentation. Recheck console fields and current UI before submission.
