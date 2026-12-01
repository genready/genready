/* global document */
// The main content of the demo page. It loads only with JavaScript on purpose:
// a crawler that reads the raw HTML (GPTBot, ClaudeBot, PerplexityBot) gets the
// header and the footer and nothing else. The text is fixed, no user input.
document.addEventListener('DOMContentLoaded', function () {
  document.getElementById('content').innerHTML = `
<section class="hero">
  <div>
    <h1>Small-batch coffee, roasted every Tuesday</h1>
    <p>We roast twelve kilos at a time and sell it within ten days. Come in for a cup,
    or take a bag home. Every bag has the roast date on the front.</p>
    <a class="cta" href="#visit">Find the shop</a>
  </div>
  <div class="cup" role="img" aria-label="A cup of coffee seen from above"></div>
</section>

<section class="block" id="menu">
  <h2>Menu</h2>
  <div class="menu">
    <div><span>Espresso<small>Our house blend, Brazil and Ethiopia</small></span><span>2.80</span></div>
    <div><span>Flat white<small>Double shot, whole or oat milk</small></span><span>3.60</span></div>
    <div><span>Filter of the week<small>Ask what is on the bar today</small></span><span>3.40</span></div>
    <div><span>Cold brew<small>Steeped for 18 hours, served over ice</small></span><span>3.90</span></div>
    <div><span>Cardamom bun<small>Baked here every morning at six</small></span><span>3.20</span></div>
    <div><span>Beans, 250 g<small>Whole or ground for your brewer</small></span><span>11.50</span></div>
  </div>
</section>

<section class="block story" id="story">
  <h2>Our story</h2>
  <p>Quillfeather started as a market stall with one grinder and a borrowed table. After two
  winters in the cold, we found a small shop with a big window and room for a roaster
  in the back.</p>
  <p>We buy green coffee from three importers who can tell us the name of the farm, the
  harvest month and the price the farmer got. If they cannot tell us, we do not buy it.</p>
  <p>We roast light to medium, because we want you to taste where the coffee comes from.
  The house blend is a little darker, for people who like their espresso with milk.</p>
</section>

<section class="block faq">
  <h2>Questions we get a lot</h2>
  <dl>
    <dt>Do you ship beans?</dt>
    <dd>Yes, inside the country. We roast on Tuesday and post on Wednesday, so your beans
    arrive within three days of roasting.</dd>
    <dt>Which grind should I choose?</dt>
    <dd>Tell us your brewer and we grind for it: fine for espresso, medium for a filter
    cone, coarse for a French press. Whole beans stay fresh longer.</dd>
    <dt>Do you have decaf?</dt>
    <dd>Yes. Our decaf comes from Colombia and is decaffeinated with water and sugar cane,
    not with chemical solvents.</dd>
    <dt>Can I bring my own cup?</dt>
    <dd>Please do. You get 30 cents off every drink in your own cup.</dd>
    <dt>Is the shop open for laptops?</dt>
    <dd>On weekdays, yes. On Saturday and Sunday the shop is busy, so we ask you to keep
    the big table free for groups.</dd>
  </dl>
</section>

<section class="block visit" id="visit">
  <div>
    <h2>Visit</h2>
    <p>Tuesday to Friday: 7:00 to 17:00<br>Saturday and Sunday: 8:00 to 16:00<br>Closed on Monday, our cleaning and cupping day.</p>
  </div>
  <div>
    <h2>Roastery tours</h2>
    <p>Every first Saturday of the month at 10:00 we open the roastery for eight people.
    You see a roast from green to brown, taste three coffees side by side and take a bag
    home. Ask at the counter to book a place.</p>
  </div>
</section>`;
});
