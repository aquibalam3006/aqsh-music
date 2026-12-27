# Email aur OTP setup

Website ka code taiyaar hai. Emails Supabase bhejta hai, isliye SMTP ki details **Supabase dashboard** mein jaati hain, `.env.local` mein nahi.

## 1. Email service chuno

| | Gmail (testing) | Resend (live site) |
|---|---|---|
| Kya chahiye | Gmail account, 2-Step Verification, App Password | Account aur apna domain |
| Host | `smtp.gmail.com` | `smtp.resend.com` |
| Port | `465` | `465` |
| Username | poora Gmail address | `resend` |
| Password | 16 akshar ka App Password | Resend ki API key |
| Sender email | wahi Gmail address | jaise `noreply@aapka-domain.com` |
| Limit | lagbhag 500 email/din | free plan mein 100/din |

- **Gmail App Password:** Google Account → Security → 2-Step Verification on karo → App passwords → naya banao. Normal Gmail password kaam nahi karega.
- **Resend:** Domains mein apna domain jodo, jo DNS records wo de unhe domain provider pe daalo, phir API key banao.

## 2. Supabase mein SMTP daalo

Authentication → Emails → SMTP Settings → **Enable custom SMTP**. Upar ki details bharo, sender name `AQSH` rakho, save karo.

## 3. Email templates badlo (zaroori)

Default emails mein sirf link hota hai, code nahi. Authentication → Emails → Templates mein in files ka content paste karo:

| Supabase template | Subject | File |
|---|---|---|
| Confirm signup | Confirm your AQSH account | `supabase/templates/confirm-signup.html` |
| Reset password | Reset your AQSH password | `supabase/templates/reset-password.html` |

Code sirf account banate waqt aata hai ("Confirm signup"). Login email aur password se hota hai, bina code ke.

## 4. URL aur limits

- **Authentication → URL Configuration:** Site URL mein `http://localhost:3000` (live hone pe `https://aapka-domain.com`). Redirect URLs mein `<site>/auth/confirm**` jodo.
- **Live server ka environment:** `SITE_URL=https://aapka-domain.com`
- **Authentication → Sign In / Providers → Email:** "Confirm email" on rakho. OTP expiry 600 second (10 minute) theek hai.
- **Authentication → Rate Limits:** custom SMTP ke baad shuru mein lagbhag 30 email/ghanta ki limit hoti hai. Zaroorat ho to badhao.

## 5. Check karo

1. `/signup` se naya account banao (naam, username, email, password), email ka code daalo.
2. Log out karke `/login` pe email aur password se login karo.
3. `/forgot-password` se reset email mangao.

Email na aaye to: spam folder, phir Supabase → Logs → Auth mein error dekho. App Password ya API key kisi ko mat bhejna, chat mein bhi nahi.
