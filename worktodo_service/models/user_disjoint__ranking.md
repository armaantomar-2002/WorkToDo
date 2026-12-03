# Model card - task_ranking (user_disjoint protocol)

* Objective: `task_ranking`
* Algorithm (selected on validation): `"hgb_regressor_grade"`
* Trained on: frozen dataset `WorkToDo_Dataset_5000_v1.0`, config `e684d297ded9`, seed 20260105
* Split: unseen-user split
* Spec: label definition, horizon, maturity and exclusions in `feature_spec.json -> objectives.task_ranking`

## Results (test split)

```json
{
 "n": {
  "train": 629193,
  "val": 139690,
  "test": 142327
 },
 "val": {
  "model": {
   "n_sessions_evaluable": 24106,
   "ndcg5": 0.8460050880303044,
   "ndcg10": 0.8817820424222418,
   "recall5": 0.897427596769702,
   "mrr": 0.6873849537678046
  },
  "baselines": {
   "random": {
    "n_sessions_evaluable": 24106,
    "ndcg5": 0.7299249343375807,
    "ndcg10": 0.7943764587107033,
    "recall5": 0.8156792965559967,
    "mrr": 0.5533698975922904
   },
   "earliest_deadline_first": {
    "n_sessions_evaluable": 24106,
    "ndcg5": 0.7339772398519093,
    "ndcg10": 0.7983466032872253,
    "recall5": 0.815757089352595,
    "mrr": 0.5593703940951513
   },
   "priority_importance": {
    "n_sessions_evaluable": 24106,
    "ndcg5": 0.8157792583453908,
    "ndcg10": 0.8581447928279272,
    "recall5": 0.8781632999477471,
    "mrr": 0.6533113872355141
   },
   "urgency_x_priority": {
    "n_sessions_evaluable": 24106,
    "ndcg5": 0.7977491497675407,
    "ndcg10": 0.8440674683500503,
    "recall5": 0.8687740926911538,
    "mrr": 0.626920889130505
   }
  },
  "gain_vs_best_baseline": {
   "d5": {
    "point": 0.03022582968491353,
    "lo": 0.026912129328688267,
    "hi": 0.03495525196892969
   },
   "d10": {
    "point": 0.023637249594314718,
    "lo": 0.02075464999238664,
    "hi": 0.02700371180597245
   },
   "dr": {
    "point": 0.01621634079113545,
    "lo": 0.013004279332619696,
    "hi": 0.0202471533577979
   },
   "dm": {
    "point": 0.0340735665322905,
    "lo": 0.02995433311535823,
    "hi": 0.03934070688157949
   }
  }
 },
 "test": {
  "model": {
   "n_sessions_evaluable": 24952,
   "ndcg5": 0.8524681853633093,
   "ndcg10": 0.885945075749728,
   "recall5": 0.9059215488997079,
   "mrr": 0.6891725504021111
  },
  "baselines": {
   "random": {
    "n_sessions_evaluable": 24952,
    "ndcg5": 0.7309515386121851,
    "ndcg10": 0.7938309484678667,
    "recall5": 0.8225933706207554,
    "mrr": 0.5496890378733518
   },
   "earliest_deadline_first": {
    "n_sessions_evaluable": 24952,
    "ndcg5": 0.7327607996521455,
    "ndcg10": 0.7956016648640629,
    "recall5": 0.8233411655677952,
    "mrr": 0.5526547739336293
   },
   "priority_importance": {
    "n_sessions_evaluable": 24952,
    "ndcg5": 0.8165816170365072,
    "ndcg10": 0.8574253401619809,
    "recall5": 0.8857444643336442,
    "mrr": 0.6457452493491689
   },
   "urgency_x_priority": {
    "n_sessions_evaluable": 24952,
    "ndcg5": 0.7977584352915117,
    "ndcg10": 0.8426210553805261,
    "recall5": 0.8749082331356275,
    "mrr": 0.6211264401098884
   }
  },
  "gain_vs_best_baseline": {
   "d5": {
    "point": 0.035886568326801926,
    "lo": 0.03226708407715417,
    "hi": 0.03944475340756536
   },
   "d10": {
    "point": 0.028519735587747102,
    "lo": 0.025567144545489303,
    "hi": 0.03150788564867736
   },
   "dr": {
    "point": 0.016919898904308974,
    "lo": 0.013319465276028142,
    "hi": 0.02032764278851303
   },
   "dm": {
    "point": 0.043427301052942284,
    "lo": 0.03790953037072936,
    "hi": 0.04911930077543349
   }
  },
  "groups": {
   "cold_start=cold(<5 responses)": {
    "n_sessions": 1917,
    "ndcg5": 0.7480551881360795,
    "recall5": 0.7553370297890847
   },
   "cold_start=warm(>=5)": {
    "n_sessions": 23035,
    "ndcg5": 0.8611575587379391,
    "recall5": 0.9203106136348713
   },
   "deadline=has_deadline": {
    "n_sessions": 629,
    "ndcg5": 0.8520869257921803,
    "recall5": 0.9080766085059978
   },
   "deadline=no_deadline": {
    "n_sessions": 24323,
    "ndcg5": 0.852478044848991,
    "recall5": 0.9058661934470758
   },
   "free_now=20-45": {
    "n_sessions": 8537,
    "ndcg5": 0.8558268583774568,
    "recall5": 0.9141220309261915
   },
   "free_now=46-90": {
    "n_sessions": 11789,
    "ndcg5": 0.8532345275216804,
    "recall5": 0.9060606782973623
   },
   "free_now=91-180": {
    "n_sessions": 4593,
    "ndcg5": 0.8446817491317777,
    "recall5": 0.8911622854062499
   },
   "occupation=administrative_worker": {
    "n_sessions": 1380,
    "ndcg5": 0.8686944986006385,
    "recall5": 0.9190663561658503
   },
   "occupation=caregiver": {
    "n_sessions": 583,
    "ndcg5": 0.8327429438991479,
    "recall5": 0.9224658428772353
   },
   "occupation=college_student": {
    "n_sessions": 2001,
    "ndcg5": 0.8371629043400994,
    "recall5": 0.9016380779115771
   },
   "occupation=corporate_professional": {
    "n_sessions": 2515,
    "ndcg5": 0.8750319436447439,
    "recall5": 0.9294108740999931
   },
   "occupation=entrepreneur": {
    "n_sessions": 1051,
    "ndcg5": 0.8702468437270409,
    "recall5": 0.9148143753625482
   },
   "occupation=exam_aspirant": {
    "n_sessions": 1418,
    "ndcg5": 0.8689933855212841,
    "recall5": 0.9147361010052012
   },
   "occupation=freelancer": {
    "n_sessions": 1648,
    "ndcg5": 0.8344387752214849,
    "recall5": 0.8954217450869235
   },
   "occupation=healthcare_worker": {
    "n_sessions": 1679,
    "ndcg5": 0.833637847034312,
    "recall5": 0.8872244099660065
   },
   "occupation=homemaker": {
    "n_sessions": 1494,
    "ndcg5": 0.8454315097025915,
    "recall5": 0.9141763529558805
   },
   "occupation=job_seeker": {
    "n_sessions": 954,
    "ndcg5": 0.8438434026168489,
    "recall5": 0.864753540305011
   },
   "occupation=manager": {
    "n_sessions": 1612,
    "ndcg5": 0.8492006621701399,
    "recall5": 0.8944814343375002
   },
   "occupation=retired_flexible": {
    "n_sessions": 920,
    "ndcg5": 0.8486929137911315,
    "recall5": 0.8977664701033542
   },
   "occupation=school_student": {
    "n_sessions": 1873,
    "ndcg5": 0.852005359371968,
    "recall5": 0.904460020768432
   },
   "occupation=shift_worker": {
    "n_sessions": 1248,
    "ndcg5": 0.8480108073392014,
    "recall5": 0.9008043654620318
   },
   "occupation=software_engineer": {
    "n_sessions": 2379,
    "ndcg5": 0.8553981826947835,
    "recall5": 0.8995907738095239
   },
   "occupation=teacher": {
    "n_sessions": 2197,
    "ndcg5": 0.8566268433400355,
    "recall5": 0.9192656500802567
   },
   "cold_start=cold(<5 responses) [baseline priority_importance]": {
    "n_sessions": 1917,
    "ndcg5": 0.6958094232983346,
    "recall5": 0.7220578386605784
   },
   "cold_start=warm(>=5) [baseline priority_importance]": {
    "n_sessions": 23035,
    "ndcg5": 0.8266324221329291,
    "recall5": 0.901385497469062
   }
  }
 },
 "best_baseline_by_validation": "priority_importance"
}
```

## Adoption

```json
{
 "task_ranking": {
  "adopted": true,
  "rule": "NDCG@5 gain over the best simple baseline (picked on validation) has a user-cluster bootstrap 95% CI above 0 on validation AND test",
  "gain_test": {
   "point": 0.035886568326801926,
   "lo": 0.03226708407715417,
   "hi": 0.03944475340756536
  },
  "baseline": "priority_importance"
 },
 "combiner": {
  "adopted": false,
  "decision": "NOT ADOPTED: validation shows no reliable gain over the base ranker (needs CI lower bound > 0 and gain >= 0.005 NDCG@5)"
 },
 "acceptance (content-only)": {
  "adopted": false,
  "baseline": "shown_rank (position only)",
  "auc_gain_test": {
   "point": -0.06344495964796903,
   "ci95": [
    -0.06788427966255206,
    -0.05829235813406461
   ]
  }
 },
 "acceptance (position-aware)": {
  "adopted": true,
  "baseline": "shown_rank (position only)",
  "auc_gain_test": {
   "point": 0.022291892230157706,
   "ci95": [
    0.02062181801454871,
    0.02395197955842014
   ]
  }
 },
 "task_completion": {
  "adopted": true,
  "baseline": "user_accept_history",
  "auc_gain_test": {
   "point": 0.2116306975862544,
   "ci95": [
    0.19963451258663334,
    0.2231753094955225
   ]
  }
 },
 "interruption_risk": {
  "adopted": true,
  "baseline": "planned_minutes",
  "auc_gain_test": {
   "point": 0.07943147874597101,
   "ci95": [
    0.07529086667740087,
    0.08346025056619334
   ]
  }
 },
 "deadline_feasibility": {
  "adopted": true,
  "decision": "ADOPTED",
  "baseline": "slack_ratio",
  "auc_gain_test": {
   "point": 0.03904853162036859,
   "ci95": [
    0.029199796922727766,
    0.04774125134858885
   ]
  }
 },
 "duration_prediction": {
  "adopted": true,
  "baseline": "median_ratio_x_estimate",
  "mae_gain_test": {
   "point": 5.106252172641998,
   "lo": 4.538015171642061,
   "hi": 5.57564971761856
  }
 },
 "preference_A": {
  "target_median_start_hour": {
   "adopted": true,
   "mae_gain_vs_persistence": {
    "point": 0.3768936266831673,
    "lo": 0.3164153452187181,
    "hi": 0.42879281393352314
   }
  },
  "target_morning_share": {
   "adopted": true,
   "mae_gain_vs_persistence": {
    "point": 0.030682649442428867,
    "lo": 0.027822693313327873,
    "hi": 0.03382836006853522
   }
  },
  "target_short_task_share": {
   "adopted": true,
   "mae_gain_vs_persistence": {
    "point": 0.014837424242722243,
    "lo": 0.010924281710343375,
    "hi": 0.01866879033586008
   }
  },
  "target_median_active_minutes": {
   "adopted": true,
   "mae_gain_vs_persistence": {
    "point": 0.8534410410078563,
    "lo": 0.38076114336957567,
    "hi": 1.1635308268619082
   }
  },
  "target_start_hour_change": {
   "adopted": true,
   "mae_gain_vs_persistence": {
    "point": 0.36033165470580186,
    "lo": 0.30322625168194045,
    "hi": 0.4089128341339222
   }
  }
 },
 "preference_B": {
  "content_only (no display rank)": {
   "adopted_for_ranking": false,
   "beats_shown_rank": false,
   "auc": 0.6372753247562646,
   "baseline_auc": 0.7296600744753283
  },
  "position_aware (+display rank
```

## Limitations

* Synthetic data: hidden behavioural factors are unobservable by design; real-user performance is unknown.
* Not adopted models are included for audit only.
* Inputs are point-in-time features (see feature spec); user ids, hidden traits and outcome fields are never inputs.
