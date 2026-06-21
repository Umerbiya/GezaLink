import Decimal from 'decimal.js';

export function computeCommissionSplit(
  closingPrice: number | string | Decimal,
  commissionSetting: {
    broker_share_percentage: number | string | Decimal;
    subcity_admin_share_percentage: number | string | Decimal;
    city_admin_share_percentage: number | string | Decimal;
    company_share_percentage: number | string | Decimal;
  },
  platformCommissionRate: number | string | Decimal = 0.20 // 20%
) {
  const brokerShare = new Decimal(commissionSetting.broker_share_percentage);
  const subcityShare = new Decimal(commissionSetting.subcity_admin_share_percentage);
  const cityShare = new Decimal(commissionSetting.city_admin_share_percentage);
  const companyShare = new Decimal(commissionSetting.company_share_percentage);

  const totalShare = brokerShare.plus(subcityShare).plus(cityShare).plus(companyShare);

  if (!totalShare.equals(100)) {
    throw new Error('COMMISSION_SPLIT_INVALID: Commission splits must sum up to exactly 100.00');
  }

  // Use decimal.js for all financial calculations
  const price = new Decimal(closingPrice);
  const platformFee = price.times(new Decimal(platformCommissionRate));

  // The shares are percentages of the platform fee
  const computeAmount = (sharePercentage: Decimal) => {
    return platformFee.times(sharePercentage.dividedBy(100)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  };

  return {
    platformFee: platformFee,
    amounts: {
      broker: computeAmount(brokerShare),
      subcity_admin: computeAmount(subcityShare),
      city_admin: computeAmount(cityShare),
      company: computeAmount(companyShare),
    }
  };
}
