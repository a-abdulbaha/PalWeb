<?php

return [
    'card_review_reminder' => [
        'title' => 'The Card Dealer is waiting!',
        'body' => '{1} You have 1 Card due for review.|[2,*] You have :count Cards due for review.',
        'action' => 'Go to Card Dealer',
    ],
    'test_push' => [
        'title' => 'PalWeb push test',
        'body' => 'Push notifications are working on this device.',
        'action' => 'Open PalWeb',
        'no_subscription' => 'Enable push notifications on this browser or native app before sending a test.',
    ],
];
