-- ============================================================
-- مقهى المعلومات — محتوى الافتتاح: ١٣ سؤالًا لبيت المقهى
--
-- قرار أحمد (٢٠٢٦-١٢-١٣): انشر المداخل الـ١٣ على الموقع.
-- الأسئلة دي مش بتاعة عضو، بتاعة «بيت المقهى» (author_id = null)،
-- عشان حساب المدير ما يتلمسش ولا يظهر اسمه على أسئلة هو ما كتبهاش.
-- صاحب السؤال في الأسئلة دي هو رئيس المجلس: هو اللي يختار أفضل إجابة.
-- يُنفَّذ مرة واحدة. آمن للتكرار (ما يضيفش لو فيه أسئلة موجودة).
-- ============================================================

alter table public.q_questions add column if not exists source_url text;
alter table public.q_questions alter column author_id drop not null;

-- القراءة: اسم السائل، أو «بيت المقهى» للأسئلة التحريرية + رابط المصدر
create or replace function public.cafe_qa_list(p_limit int default 30)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_out jsonb;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select coalesce(jsonb_agg(q order by (q->>'createdAt')::bigint desc), '[]'::jsonb) into v_out from (
    select jsonb_build_object(
      'id', x.id, 'text', x.text,
      'author', coalesce(public.cafe_pseudonym(x.author_id), 'بيت المقهى'),
      'mine', x.author_id is not null and x.author_id = v_uid,
      'canAccept', (x.author_id = v_uid) or (x.author_id is null and public.cafe_is_chair()),
      'weekly', x.is_weekly, 'source', x.source_url,
      'answersCount', x.answers_count, 'acceptedAnswerId', x.accepted_answer_id,
      'createdAt', public.cafe_ms(x.created_at),
      'answers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', a.id, 'body', a.body, 'author', public.cafe_pseudonym(a.author_id),
          'mine', a.author_id = v_uid, 'source', a.source_url,
          'correction', a.is_correction, 'accepted', a.id = x.accepted_answer_id,
          'words', public.cafe_words(a.body), 'at', public.cafe_ms(a.created_at)
        ) order by a.created_at)
        from public.q_answers a where a.question_id = x.id), '[]'::jsonb)
    ) as q
    from (select * from public.q_questions order by created_at desc limit greatest(coalesce(p_limit, 30), 1)) x
  ) s;
  return v_out;
end $$;
revoke all on function public.cafe_qa_list(int) from public, anon;
grant execute on function public.cafe_qa_list(int) to authenticated;

-- الإجابة: ما يجاوبش على سؤاله، وما ياخدش نقاط «٣ إجابات» لو السؤال مش بتاع عضو
create or replace function public.cafe_qa_answer(p_question uuid, p_body text, p_source text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_src text := nullif(btrim(coalesce(p_source, '')), '');
  v_q public.q_questions;
  v_cfg public.cafe_config;
  v_words int;
  v_is_first boolean;
  v_awarded int := 0;
  v_id uuid;
  v_inviter uuid;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_q from public.q_questions where id = p_question for update;
  if v_q.id is null then perform public.cafe_fail('NOT_FOUND', 'السؤال مش موجود.'); end if;
  if v_q.author_id is not null and v_q.author_id = v_uid then
    perform public.cafe_fail('OWN_QUESTION', 'ما ينفعش تجاوب على سؤالك — مفيش نقاط لده.');
  end if;
  if exists (select 1 from public.q_answers a where a.question_id = p_question and a.author_id = v_uid) then
    perform public.cafe_fail('ALREADY_ANSWERED', 'جاوبت على السؤال ده قبل كده — إجابة واحدة بس لكل عضو.');
  end if;
  v_words := public.cafe_words(v_body);
  if v_words < coalesce(v_cfg.q_min_words, 20) then
    perform public.cafe_fail('TOO_SHORT',
      'الإجابة لازم تكون ' || coalesce(v_cfg.q_min_words, 20) || ' كلمة على الأقل عشان تاخد نقاط. كتبت ' || v_words || '.');
  end if;

  v_is_first := (v_q.answers_count = 0);

  insert into public.q_answers (question_id, author_id, body, source_url, is_correction)
  values (p_question, v_uid, v_body, v_src, v_src is not null)
  returning id into v_id;

  update public.q_questions set answers_count = answers_count + 1 where id = p_question;

  v_awarded := coalesce(v_cfg.q_answer_points, 5);
  if v_is_first then v_awarded := v_awarded * greatest(coalesce(v_cfg.q_first_multiplier, 2), 1); end if;
  perform public.cafe_reward(v_uid, v_awarded, 'answer');

  if (v_q.answers_count + 1) >= 3 and not v_q.rewarded_three and v_q.author_id is not null then
    perform public.cafe_reward(v_q.author_id, coalesce(v_cfg.q_three_answers_points, 5), 'three_answers');
    update public.q_questions set rewarded_three = true where id = p_question;
  end if;

  select p.invited_by into v_inviter from public.profiles p where p.id = v_uid and p.invite_rewarded = false;
  if v_inviter is not null then
    perform public.cafe_reward(v_inviter, coalesce(v_cfg.q_invite_points, 10), 'invite');
    update public.profiles set invite_rewarded = true where id = v_uid;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'points', v_awarded, 'first', v_is_first);
end $$;
revoke all on function public.cafe_qa_answer(uuid, text, text) from public, anon;
grant execute on function public.cafe_qa_answer(uuid, text, text) to authenticated;

-- الاختيار: صاحب السؤال، أو رئيس المجلس لو السؤال بتاع بيت المقهى
create or replace function public.cafe_qa_accept(p_answer uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_a public.q_answers;
  v_q public.q_questions;
  v_cfg public.cafe_config;
  v_pts int;
begin
  if v_uid is null then perform public.cafe_fail('NO_SESSION', 'سجّل الدخول أولًا.'); end if;
  select * into v_cfg from public.cafe_config;
  select * into v_a from public.q_answers where id = p_answer;
  if v_a.id is null then perform public.cafe_fail('NOT_FOUND', 'الإجابة مش موجودة.'); end if;
  select * into v_q from public.q_questions where id = v_a.question_id for update;
  if v_q.author_id is null then
    if not public.cafe_is_chair() then perform public.cafe_fail('FORBIDDEN', 'السؤال ده بتاع بيت المقهى، ورئيس المجلس هو اللي يختار.'); end if;
  elsif v_q.author_id <> v_uid then
    perform public.cafe_fail('FORBIDDEN', 'صاحب السؤال بس هو اللي يختار.');
  end if;
  if v_q.accepted_answer_id is not null then perform public.cafe_fail('ALREADY_ACCEPTED', 'السؤال ده اتختار له إجابة خلاص.'); end if;

  update public.q_questions set accepted_answer_id = p_answer, accepted_at = now() where id = v_q.id;

  v_pts := case when v_a.is_correction then coalesce(v_cfg.q_correction_points, 30)
                else coalesce(v_cfg.q_accepted_points, 15) end;
  perform public.cafe_reward(v_a.author_id, v_pts, case when v_a.is_correction then 'correction' else 'accepted' end);
  return jsonb_build_object('ok', true, 'points', v_pts);
end $$;
revoke all on function public.cafe_qa_accept(uuid) from public, anon;
grant execute on function public.cafe_qa_accept(uuid) to authenticated;

-- الأسئلة الافتتاحية: مرة واحدة بس
do $$
begin
  if exists (select 1 from public.q_questions) then
    raise notice 'الأسئلة موجودة بالفعل — مفيش إضافة';
    return;
  end if;
  insert into public.q_questions (author_id, text, source_url, created_at) values
  (null, 'كوكب الزهرة: يومه أطول من سنته

كوكب الزهرة يلف حول الشمس في ٢٢٥ يومًا أرضيًا، لكنه يلف حول نفسه في ٢٤٣ يومًا، أي أن اليوم عليه أطول من سنته. وهو يدور في اتجاه معاكس للأرض، فتشرق الشمس فيه من الغرب. تخيل أن تعيش يومًا واحدًا ترى فيه سنة كاملة تمر. أي كوكب تختار: يومه طويل جدًا أم قصير جدًا؟', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/venusfact.html', now() - interval '13 minutes'),
  (null, 'في الأرض أشجار أكثر من نجوم مجرتنا

قدّر علماء في دراسة بمجلة Nature سنة ٢٠١٥ أن عدد الأشجار على الأرض نحو ٣٫٠٤ تريليون شجرة، وهو أكبر من تقديرات عدد نجوم درب التبانة التي تُحسب بمئات المليارات. ومع ذلك الغابات ليست في أمان. لو كان بيدك أن تعيد الشجر إلى مكان واحد على الأرض، تختار أين؟', 'https://www.nature.com/articles/nature14967', now() - interval '12 minutes'),
  (null, 'القارة الوحيدة في الأنصاف الأربعة

خط الاستواء يقسم الأرض شمالًا وجنوبًا، وخط غرينتش يقسمها شرقًا وغربًا. القارة الوحيدة التي يمر بها الخطان معًا هي إفريقيا، فهي تقع في الأنصاف الأربعة. سمِّ بلدًا إفريقيًا يمر به خط غرينتش.', 'https://www.geographyrealm.com/continent-lies-four-hemispheres/', now() - interval '11 minutes'),
  (null, 'الأخطبوط له ثلاثة قلوب ودم أزرق

للأخطبوط ثلاثة قلوب: قلب يضخ الدم إلى الجسم وقلبان يضخانه إلى الخياشيم. ودمه أزرق لأن الأكسجين يُحمل فيه على النحاس لا على الحديد. وأغرب من ذلك أن أحد قلوبه يتوقف عن النبض أثناء السباحة، فيفضّل الزحف. تعرف كائنًا آخر يستخدم معدنًا غير الحديد في دمه؟', 'https://www.montereybayaquarium.org/animals-the-ocean/animals-a-to-z/day-octopus', now() - interval '10 minutes'),
  (null, 'أكبر صحراء في العالم مغطاة بالجليد

أنتاركتيكا أعلى قارات الأرض وأجفها، مع أنها مغطاة بالجليد. المطر فيها أقل من الصحراء الكبرى، ولهذا يصنّفها العلماء صحراء باردة. أرض كلها جليد ولا تمطر تقريبًا. ما الذي يجعل الجليد يتراكم فيها أصلًا؟', 'https://www.climate.gov/news-features/features/antarctica-colder-arctic-it%E2%80%99s-still-losing-ice', now() - interval '9 minutes'),
  (null, 'قرون طويلة لم يقرأ أحد الهيروغليفية

ظلت الهيروغليفية قرونًا بلا من يقرأها، حتى أعلن شامبليون في ١٤ سبتمبر ١٨٢٢ أنه حلّ الشفرة. كان المفتاح حجر رشيد، المكتوب عليه النص نفسه بثلاث كتابات. المصريون اليوم لا يقرؤون لغة أجدادهم، والسبب ليس النسيان بل انقطاع التعليم بها. لو قدرت تقرأ لغة منقرضة واحدة، تختار أي لغة؟', 'https://www.britishmuseum.org/exhibitions/hieroglyphs-unlocking-ancient-egypt/egyptian-hieroglyphs-decipherment-timeline', now() - interval '8 minutes'),
  (null, 'أقدم جامعة ما زالت تعمل عربية

أُسس الأزهر في القاهرة سنة ٩٧٠ ميلادية، ويعتبره كثيرون أقدم جامعة ما زالت تدرّس حتى الآن. أي أن أقدم مؤسسة تعليمية باقية في العالم بدأت في مدينة عربية. ما أقدم شيء في مدينتك ما زال يعمل كما هو؟', 'https://www.britishmuseum.org/exhibitions/hieroglyphs-unlocking-ancient-egypt/egyptian-hieroglyphs-decipherment-timeline', now() - interval '7 minutes'),
  (null, 'رقم واحد يحكي حكاية طريق مائي

إيرادات قناة السويس في السنة المالية ٢٠٢٣/٢٠٢٤ بلغت ٧٫٢ مليار دولار، بعد ٩٫٤ مليار في السنة السابقة، أي انخفاضًا بنحو ٢٣٪. السبب ليس قلة السفن فقط، بل تحويل مساراتها بعيدًا عن البحر الأحمر. رقم في مصر يتأثر بحدث بعيد آلاف الكيلومترات. لو أُغلقت القناة شهرًا، ما أول شيء تلاحظه في السوق؟', 'https://www.reuters.com/business/autos-transportation/suez-canal-revenue-drops-some-shippers-shun-red-sea-2024-07-18/', now() - interval '6 minutes'),
  (null, 'كلمة algorithm جاءت من اسم عالم عربي

كلمة algorithm أصلها اسم محمد بن موسى الخوارزمي، عن طريق ترجمة لاتينية لكتابه في الحساب اسمها Algoritmi de numero Indorum. أي أن مصطلحًا أساسيًا في علوم الحاسب اليوم أصله اسم عربي من القرن التاسع. تعرف كلمة عربية أخرى تريد أن تعرف أصلها في لغة أجنبية؟', 'https://kids.britannica.com/scholars/article/algorithm/5707', now() - interval '5 minutes'),
  (null, 'أطول نهر في العالم: سؤال لم يُحسم

المراجع الكبرى مثل Guinness وBritannica تقول إن النيل أطول نهر في العالم، لكن البرازيل وباحثين آخرين يقولون إن الأمازون أطول. الخلاف ليس في القياس وحده، بل في تحديد منبع كل نهر. رقم واحد في كتاب الجغرافيا يتغير بحسب من يقيس. من يستحق اللقب في رأيك؟', 'https://www.washingtonpost.com/world/2023/06/12/amazon-nile-longest-river/', now() - interval '4 minutes'),
  (null, 'رغيف الخبز في مصر مربوط بسفن

تستورد مصر نحو ١٢٫٥ مليون طن قمح في السنة، وهي من أكبر مستوردي القمح في العالم. أي أن رغيف الخبز اليومي يعتمد على سفن قادمة من الخارج، وسعره مرتبط بأسعار عالمية وحروب في أماكن بعيدة. لو أردت تقليل هذا الاعتماد، ما أول قرار تتخذه؟', 'https://www.fas.usda.gov/data/egypt-grain-and-feed-update-7', now() - interval '3 minutes'),
  (null, 'أخفض نقطة في مصر

في الصحراء الغربية منخفض ينزل ١٣٣ مترًا تحت سطح البحر، وتبلغ مساحته نحو ١٨١٠٠ كيلومتر مربع. لو وقفت في وسطه لكنت أقرب إلى باطن الأرض من أي مكان آخر في مصر. لماذا لا يُملأ هذا المنخفض بمياه البحر لصناعة بحيرة؟', 'https://www.britannica.com/place/Qattara-Depression', now() - interval '2 minutes'),
  (null, 'لقب بحري إنجليزي أصله عربي

كلمة admiral أصلها العربي «أمير»، ثم «أمير البحر» أي قائد الأسطول، ووصلت إلى أوروبا عن طريق الفرنسية والإيطالية في العصور الوسطى. أي أن لقبًا بحريًا في أقوى أسطول في العالم يحمل في أصله كلمة عربية. تعرف كلمة أخرى وصلت من العربية إلى لغات أخرى؟', 'https://www.etymonline.com/word/admiral', now() - interval '1 minutes');
end $$;

select count(*) as questions, count(*) filter (where author_id is null) as house_questions from public.q_questions;
