# Register AeroBeat's US toll-free SMS number

For Derrick. This prepares the AWS form; it does not request a number, submit a registration, or turn on sending.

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

> A signed-in adult athlete opens AeroBeat's Friends notification settings, enters their US mobile number, and affirmatively selects SMS consent. The consent control is not preselected. The screen explains the brand, maximum frequency, possible message/data charges, STOP and HELP, and that consent is not required to use the game. The athlete requests a six-digit verification code and enters that code in the game. Recurring SMS stays off until verification succeeds. The athlete can turn SMS off in settings or reply STOP. Teen accounts cannot enable SMS. Terms and Privacy Policy are linked at the point of consent.

**Exact current server consent copy:**

> Text me AeroBeat friend alerts. Up to 3 msgs/week. Msg & data rates may apply. Reply STOP to cancel, HELP for help. Consent is not required to use AeroBeat.

Before submitting, compare the screenshot and actual UI to this description. If a disclosure or link is absent, fix it rather than claiming it is present. A phone-number field alone is not consent.

### Screenshot evidence — required before submission

**Not submission-ready: the production SMS consent and code-entry UI is not implemented yet.** Friends Lead confirmed this on 2026-12-02. A corrected proposed-design image may be prepared if AWS accepts it, but it must be labeled as a mockup, never installed behavior. The actual opt-in workflow must be implemented and tested before SMS is enabled.

**Do not submit the existing `28-notifications-sms-flat.jpg` capture unchanged.** It is stale: it says four messages/week and omits HELP and the not-required-for-use wording. The layouts owner is being asked for a corrected proposed-design capture. No delivered production code-entry capture exists yet. Do not use a screenshot with a real athlete's phone number; use clearly labeled test data.

AWS requests opt-in workflow image evidence; its guide lists PNG and a 400 KB maximum. If necessary, provide a legible combined image of both states. Keep source captures too. The friends Lead was asked to provide the current UI wording and images.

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
- Actual screenshots show the disclosures and policy links claimed above.
- Test inbound STOP and HELP on the provisioned originator before enabling recurring messages.
- Complete the business/contact/address fields privately in AWS.
- Keep both notification sending settings off during registration. SES email approval is separate from toll-free SMS registration.
- Review all fields, submit in AWS yourself, and record the registration's status. No promise of approval time is made here.

## AWS references

- [Request a phone number](https://docs.aws.amazon.com/sms-voice/latest/userguide/phone-numbers-request.html)
- [US toll-free registration form](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-tfn-register.html)
- [Opt-in requirements checklist](https://docs.aws.amazon.com/sms-voice/latest/userguide/registration-help-quickstart.html)

Prepared 2026-12-02 from the approved use case, server consent/templates in `src/domain/notify.js`, and AWS documentation. Recheck console fields and current UI before submission.
